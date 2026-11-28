// Gadget synthesis (M17): given a synthesis block (a search space of concrete
// gadgets) and the properties and contracts written on it, find the
// smallest fact set that meets them, by a counterexample-guided loop.
//
// - The candidates: the fixed facts, plus facts of the `use` predicates over
//   the ports and the inner elements x(1..n), whose arguments range over the
//   elements, the sort values and the `ints`. A predicate drawn as an
//   undirected link is tried in one orientation and without loops. Each inner
//   element gets a kind (a unary element predicate) and must occur in some
//   added fact; inner elements are ordered by the number of facts they occur
//   in, which breaks their symmetry.
// - Sizes are tried in order (elements, then added facts, or the reverse with
//   `minimise facts, elements.`). For each size, one clingo program guesses a
//   candidate; the candidate is checked with the ordinary relation and query
//   programs; what fails becomes a constraint of the guess program (see
//   synthRewrite.ts), and the loop repeats until a candidate passes or the
//   guess program has no answer set left. Every learned constraint is a
//   necessary condition, so the first size with a passing candidate is the
//   smallest within the schema, and "none" is a definite answer.
// - A target is a property (expanded into a propositional formula over its
//   ground `sat` queries) or a contract (its allowed rows must all be
//   realisable for `exact` and `complete`; a realised row outside them is
//   learned when found, for `exact` and `sound`).
// - A passing candidate is checked again by the ordinary property and
//   contract checks before it is reported.
import type { AspEngine, SolveRequest } from '@gadgetlab/engine/api';
import {
  assembleContract,
  assembleGadget,
  assembleQuery,
  defaultObserveRules,
  fragmentSubs,
  mapDiagnostics,
  sortFacts,
  type QueryLiteral,
} from './assemble';
import { checkObject, dependencies } from './check';
import { fingerprint } from './fingerprint';
import {
  compare,
  domainValues,
  evalTerm,
  substituteLiteral,
  type Formula,
  type TermEnv,
} from './formula';
import { DEFAULT_LIMITS, type Limits } from './limits';
import {
  getBlock,
  type Block,
  type Contract,
  type Gadget,
  type Problem,
  type Project,
  type ProjectDiagnostic,
  type Property,
  type Synthesis,
} from './model';
import { parseFile } from './parser';
import { RelationCache } from './relation';
import { SourceFile } from './source';
import {
  definedNames,
  killable,
  killCopy,
  queryCopy,
  renameAtoms as renameIn,
  statementsOfText,
} from './synthRewrite';
import { compareTerms, parseTerm, showTerm, type Term } from './term';
import { viewOf } from './view';

export interface SynthProgress {
  /** The size being tried: inner elements and added facts. */
  inner: number;
  facts: number;
  iterations: number;
  candidates: number;
  learned: number;
  solverCalls: number;
}

export interface SynthGadget {
  /** The gadget block's text, ready to insert. */
  text: string;
  /** Every fact of the gadget, canonical. */
  facts: string[];
  /** Inner elements, facts added to the fixed ones, and elements in all. */
  inner: number;
  added: number;
  elements: number;
  /** The relation of the gadget, one row per interface state. */
  relation: string[][];
}

export interface SynthResult {
  /** `found`: a smallest gadget within the schema; `none`: no gadget within it. */
  status: 'found' | 'none' | 'unknown' | 'error';
  message: string;
  gadget?: SynthGadget;
  /** `learning`: constraints from counterexamples; `enumeration`: one candidate at a time. */
  mode: 'learning' | 'enumeration';
  stats: SynthProgress & { sizes: number };
  diagnostics: ProjectDiagnostic[];
  timeMs: number;
}

export interface SynthOptions {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  onProgress?: (p: SynthProgress) => void;
  /** The name of the gadget block in the result; `<synthesis>_found` by default. */
  gadgetName?: string;
}

class SynthError extends Error {
  constructor(
    message: string,
    readonly status: 'error' | 'unknown' = 'error',
    readonly diagnostics: ProjectDiagnostic[] = [],
  ) {
    super(message);
  }
}

/** A propositional formula over ground queries. */
type PF =
  | { t: 'const'; v: boolean }
  | { t: 'and' | 'or'; xs: PF[] }
  | { t: 'not'; x: PF }
  | { t: 'q'; j: number };

interface Query {
  /** The target whose `assuming` applies. */
  target: number;
  literals: QueryLiteral[];
}

/** Expands a property's formula into a propositional formula over ground `sat` queries. */
function expandFormula(
  f: Formula,
  env: TermEnv,
  problem: Problem,
  target: number,
  queries: Query[],
  keys: Map<string, number>,
): PF {
  const query = (literals: QueryLiteral[]): PF => {
    const key = JSON.stringify([target, literals]);
    let j = keys.get(key);
    if (j === undefined) {
      j = queries.length;
      queries.push({ target, literals });
      keys.set(key, j);
    }
    return { t: 'q', j };
  };
  switch (f.f) {
    case 'quant': {
      const values = domainValues(f.domain, env, problem.sorts);
      const out: PF[] = [];
      const bind = (k: number, vars: Map<string, Term>) => {
        if (k === f.vars.length) {
          out.push(expandFormula(f.body, { ...env, vars }, problem, target, queries, keys));
          return;
        }
        for (const v of values) bind(k + 1, new Map(vars).set(f.vars[k]!.name, v));
      };
      bind(0, new Map(env.vars));
      return { t: f.q === 'forall' ? 'and' : 'or', xs: out };
    }
    case 'bin': {
      const l = expandFormula(f.l, env, problem, target, queries, keys);
      const r = expandFormula(f.r, env, problem, target, queries, keys);
      if (f.op === '&') return { t: 'and', xs: [l, r] };
      if (f.op === '|') return { t: 'or', xs: [l, r] };
      if (f.op === '->') return { t: 'or', xs: [{ t: 'not', x: l }, r] };
      return {
        t: 'or',
        xs: [
          { t: 'and', xs: [l, r] },
          {
            t: 'and',
            xs: [
              { t: 'not', x: l },
              { t: 'not', x: r },
            ],
          },
        ],
      };
    }
    case 'not':
      return { t: 'not', x: expandFormula(f.x, env, problem, target, queries, keys) };
    case 'cmp':
      return { t: 'const', v: compare(f.op, evalTerm(f.l, env), evalTerm(f.r, env)) };
    case 'query': {
      const lits = f.literals.map((l) => substituteLiteral(l, env));
      if (f.kind === 'qsat') throw new SynthError('a target of a synthesis cannot use `qsat`');
      if (f.kind === 'sat') return query(lits.map((text) => ({ text })));
      // forced(L1, …, Ln) is !sat(not L1) & … & !sat(not Ln)
      return {
        t: 'and',
        xs: lits.map((text) => ({ t: 'not' as const, x: query([{ text, negate: true }]) })),
      };
    }
  }
}

function evalPF(f: PF, values: boolean[]): boolean {
  switch (f.t) {
    case 'const':
      return f.v;
    case 'and':
      return f.xs.every((x) => evalPF(x, values));
    case 'or':
      return f.xs.some((x) => evalPF(x, values));
    case 'not':
      return !evalPF(f.x, values);
    case 'q':
      return values[f.j]!;
  }
}

/** The lines that make `gl_f(<id>)` hold iff the formula does, over the atoms `gl_q(j)`. */
function encodePF(f: PF, lines: string[], counter: { n: number }): string {
  const id = `gl_f(${counter.n++})`;
  switch (f.t) {
    case 'const':
      if (f.v) lines.push(`${id}.`);
      break;
    case 'q':
      lines.push(`${id} :- gl_q(${f.j}).`);
      break;
    case 'not':
      lines.push(`${id} :- not ${encodePF(f.x, lines, counter)}.`);
      break;
    case 'and': {
      const xs = f.xs.map((x) => encodePF(x, lines, counter));
      lines.push(xs.length ? `${id} :- ${xs.join(', ')}.` : `${id}.`);
      break;
    }
    case 'or':
      for (const x of f.xs) lines.push(`${id} :- ${encodePF(x, lines, counter)}.`);
      break;
  }
  return id;
}

/** The name of inner elements: `x`, or the first of y, z, w, v that no port starts with. */
function innerLetter(ports: string[]): string {
  return (
    ['x', 'y', 'z', 'w', 'v'].find((l) => !ports.some((p) => p === l || p.startsWith(`${l}(`))) ??
    'gl_x'
  );
}

/** Gives a project with the synthesis block replaced by a concrete gadget of these facts. */
function withGadget(
  project: Project,
  block: Synthesis,
  facts: string[],
  name = block.name,
): { project: Project; gadget: Gadget; text: string } {
  const text = gadgetText(block, facts, name);
  const parsed = parseFile(new SourceFile(`synthesis:${block.name}`, `gadgetlab 1\n${text}`, true));
  const gadget = parsed.blocks.find((b): b is Gadget => b.kind === 'gadget');
  if (!gadget || parsed.diagnostics.some((d) => d.severity === 'error'))
    throw new SynthError(
      `the candidate gadget does not parse: ${parsed.diagnostics[0]?.message ?? ''}`,
    );
  const blocks = project.blocks.filter((b) => b !== block).concat(gadget);
  const byName = new Map(project.byName);
  byName.set(name, gadget);
  return {
    project: { ...project, files: [...project.files, parsed.file], blocks, byName },
    gadget,
    text,
  };
}

/** The text of a gadget block with these facts, grouped by predicate. */
export function gadgetText(block: Synthesis, facts: string[], name = block.name): string {
  const by = new Map<string, string[]>();
  for (const f of facts) {
    const t = parseTerm(f);
    const key = t.t === 'fun' ? `${t.name}/${t.args.length}` : f;
    if (!by.has(key)) by.set(key, []);
    by.get(key)!.push(f);
  }
  const lines = [...by.values()].map((fs) => `    ${fs.map((f) => `${f}.`).join(' ')}`);
  return [
    `gadget ${name} : ${block.problem.name} {`,
    `  ports { ${block.ports.map((p) => `${p.key}.`).join(' ')} }`,
    '  facts {',
    ...lines,
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * The fingerprint of a synthesis: the text of the block, its problem and its
 * targets, the limits that bound it, and the engine version. An unchanged
 * search need not run again.
 */
export async function synthesisFingerprint(
  project: Project,
  block: Synthesis,
  engineVersion: string,
  limits: Partial<Limits> = {},
): Promise<string> {
  const l = { ...DEFAULT_LIMITS, ...limits };
  const deps = dependencies(project, block.name);
  const texts = project.blocks
    .filter((b) => deps.has(b.name))
    .map((b) => [b.name, b.file.text.slice(b.span.start, b.span.end)])
    .sort((x, y) => (x[0]! < y[0]! ? -1 : 1));
  return fingerprint({
    check: 'synthesis',
    engine: engineVersion,
    limits: [l.synthesisCalls, l.synthesisIterations, l.explicitTimeoutMs, l.tableRows],
    blocks: texts,
  });
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Runs a synthesis block. */
export async function synthesise(
  project: Project,
  block: Synthesis,
  engine: AspEngine,
  opts: SynthOptions = {},
): Promise<SynthResult> {
  const started = performance.now();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const stats = {
    inner: 0,
    facts: 0,
    iterations: 0,
    candidates: 0,
    learned: 0,
    solverCalls: 0,
    sizes: 0,
  };
  let mode: SynthResult['mode'] = 'learning';
  const diagnostics: ProjectDiagnostic[] = [];
  const result = (
    status: SynthResult['status'],
    message: string,
    gadget?: SynthGadget,
  ): SynthResult => ({
    status,
    message,
    ...(gadget ? { gadget } : {}),
    mode,
    stats: { ...stats },
    diagnostics,
    timeMs: performance.now() - started,
  });
  const signal = opts.signal;
  const solve = async (req: SolveRequest) => {
    if (signal?.aborted) throw new SynthError('cancelled', 'unknown');
    if (stats.solverCalls >= limits.synthesisCalls)
      throw new SynthError(`more than ${limits.synthesisCalls} solver calls`, 'unknown');
    stats.solverCalls++;
    const r = await engine.solve({ timeoutMs: limits.explicitTimeoutMs, ...req }, signal);
    if (r.status === 'unknown')
      throw new SynthError(signal?.aborted ? 'cancelled' : 'a solver call timed out', 'unknown');
    return r;
  };

  try {
    const problem = getBlock(project, block.problem.name, 'problem');
    if (!problem) throw new SynthError(`unknown problem \`${block.problem.name}\``);
    const targets = project.blocks.filter(
      (b): b is Property | Contract =>
        (b.kind === 'property' || b.kind === 'contract') && b.gadget.name === block.name,
    );
    if (targets.length === 0)
      throw new SynthError(
        `synthesis \`${block.name}\` has no target: write a property or contract on it`,
      );
    const ports = block.ports.map((p) => p.key);
    const witness = new Set(problem.witnessSig.map((w) => w.name));
    const witnessShow = problem.witnessSig
      .map((w) => `#show ${w.name}/${w.args.length}.`)
      .join(' ');

    // the fixed facts, ground
    const fixedSub = block.subs.find((s) => s.name === 'fixed');
    const fixedProgram = [
      sortFacts(problem) || '%',
      problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' '),
      fixedSub?.body ?? '',
      '#show.',
      problem.instanceSig.map((d) => `#show ${d.name}/${d.args.length}.`).join(' '),
    ].join('\n');
    const fr = await solve({ program: fixedProgram, models: 2 });
    if (fr.status === 'error') throw new SynthError('clingo reported an error in `fixed`');
    if (fr.status !== 'sat' || fr.models.length !== 1)
      throw new SynthError('`fixed` must have exactly one answer set');
    const fixed = fr.models[0]!.map((a) => showTerm(parseTerm(a)));
    const fixedSet = new Set(fixed);

    // the program the copies rename: fragment, observe rules, and each target's assuming
    const fragment = fragmentSubs(problem)
      .map((s) => s.body)
      .join('\n');
    const observe =
      problem.subs
        .filter((s) => s.name === 'observe')
        .map((s) => s.body)
        .join('\n') || defaultObserveRules(problem);
    const base = `${fragment}\n${observe}`;
    const baseStatements = statementsOfText(base);
    const instanceNames = new Set(problem.instanceSig.map((d) => d.name));
    const sortNames = new Set(problem.sorts.keys());
    const names = new Set(
      [...definedNames(baseStatements), ...witness, 'state', 'summary'].filter(
        (n) => !instanceNames.has(n) && !sortNames.has(n) && n !== 'port',
      ),
    );
    const targetStatements = targets.map((t) =>
      statementsOfText(`${base}\n${t.subs.find((s) => s.name === 'assuming')?.body ?? ''}`),
    );
    if (!targetStatements.every((st) => killable(st, witness))) mode = 'enumeration';

    // the queries of the targets
    const queries: Query[] = [];
    const keys = new Map<string, number>();
    const formulas: PF[] = [];
    const contracts: {
      index: number;
      contract: Contract;
      allowed: Set<string>;
      rows: string[][];
    }[] = [];
    const cache = new RelationCache();
    const fixedProject = withGadget(project, block, fixed);
    for (const [index, t] of targets.entries()) {
      if (t.kind === 'property') {
        if (!t.formula?.ast) throw new SynthError(`property \`${t.name}\` has no formula`);
        if (t.sweeps.length)
          throw new SynthError('a target of a synthesis cannot sweep parameters');
        formulas.push(
          expandFormula(
            t.formula.ast,
            { vars: new Map(), params: new Map() },
            problem,
            index,
            queries,
            keys,
          ),
        );
      } else {
        const c = getBlock(fixedProject.project, t.name, 'contract')!;
        const program = assembleContract(fixedProject.project, c);
        const r = await cache.get(program, ports, t.name, engine, {
          rowLimit: limits.tableRows,
          timeoutMs: limits.explicitTimeoutMs,
          ...(signal ? { signal } : {}),
        });
        stats.solverCalls++;
        if (r.status !== 'ok' || !r.relation)
          throw new SynthError(
            `the allowed rows of \`${t.name}\`: ${r.message ?? r.status}`,
            r.status === 'unknown' ? 'unknown' : 'error',
            r.diagnostics,
          );
        contracts.push({
          index,
          contract: t,
          rows: r.relation.rows,
          allowed: new Set(r.relation.rows.map((row) => row.join(' '))),
        });
      }
    }

    const letter = innerLetter(ports);
    const order = block.order;
    const sizes: [number, number][] = [];
    const innerRange = Array.from(
      { length: block.inner.max - block.inner.min + 1 },
      (_, k) => block.inner.min + k,
    );
    const factRange = Array.from({ length: block.maxFacts + 1 }, (_, k) => k);
    if (order[0] === 'elements')
      for (const n of innerRange) for (const k of factRange) sizes.push([n, k]);
    else for (const k of factRange) for (const n of innerRange) sizes.push([n, k]);

    let lastN = -1;
    let space: ReturnType<typeof candidateSpace> | undefined;
    let learned: string[] = [];
    let nogoods: Map<number, string[]> = new Map();
    const killedWitness = new Set<string>();
    for (const [n, k] of sizes) {
      stats.sizes++;
      stats.inner = n;
      stats.facts = k;
      if (n !== lastN) {
        space = candidateSpace(problem, block, ports, n, letter, fixedSet);
        learned = [];
        nogoods = new Map();
        killedWitness.clear();
        lastN = n;
      }
      const sp = space!;
      if (k > sp.candidates.length) continue;
      for (;;) {
        stats.iterations++;
        opts.onProgress?.({ ...stats });
        if (stats.iterations > limits.synthesisIterations)
          throw new SynthError(`more than ${limits.synthesisIterations} iterations`, 'unknown');
        const guess = [
          sortFacts(problem) || '%',
          problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' '),
          '#defined port/1. #defined gl_q/1. #defined gl_kind/1.',
          ports.map((p) => `port(${p}).`).join(' '),
          ...fixed.map((f) => `${f}.`),
          ...sp.kindFacts.map((f) => `${f}.`),
          ...sp.lines,
          `:- #count { A : gl_add(A) } != ${k}.`,
          ...(mode === 'learning'
            ? setupLines(problem, formulas, contracts, queries, targetStatements, names)
            : []),
          ...learned,
          ...(nogoods.get(k) ?? []),
          '#show gl_add/1. #show gl_kind/1.',
        ].join('\n');
        const g = await solve({ program: guess, models: 1 });
        if (g.status === 'error') {
          const d = g.diagnostics.find((x) => x.severity === 'error');
          throw new SynthError(
            `clingo reported an error in the search program${d ? `: ${d.message}` : ''}`,
          );
        }
        if (g.status === 'unsat') break;
        stats.candidates++;
        const atoms = g.models[0]!;
        const added = atoms.flatMap((a) => {
          const t = parseTerm(a);
          return t.t === 'fun' && t.name === 'gl_add' ? [showTerm(t.args[0]!)] : [];
        });
        const kinds = atoms.flatMap((a) => {
          const t = parseTerm(a);
          return t.t === 'fun' && t.name === 'gl_kind' ? [showTerm(t.args[0]!)] : [];
        });
        const facts = [...fixed, ...sp.kindFacts, ...kinds, ...added]
          .map(parseTerm)
          .sort(compareTerms)
          .map(showTerm);
        const cand = withGadget(project, block, facts);
        let ok = true;
        let progress = false;

        // properties: the value of every query, and the formulas
        const values: boolean[] = [];
        const witnesses: (string[] | undefined)[] = [];
        if (formulas.length) {
          for (const q of queries) {
            const t = getBlock(cand.project, targets[q.target]!.name, targets[q.target]!.kind) as
              Property | Contract;
            const program = assembleQuery(
              assembleGadget(cand.project, cand.gadget, t),
              q.literals,
              problem.witnessSig,
              'query',
              block.name,
            );
            const r = await solve({ program: program.text, models: 1 });
            if (r.status === 'error')
              throw new SynthError(
                `clingo reported an error in a query of \`${t.name}\``,
                'error',
                mapDiagnostics(program, r.diagnostics, block.name),
              );
            values.push(r.status === 'sat');
            witnesses.push(
              r.status === 'sat'
                ? r.models[0]!.filter((a) => {
                    const x = parseTerm(a);
                    return x.t === 'fun' && witness.has(x.name);
                  })
                : undefined,
            );
          }
          if (!formulas.every((f) => evalPF(f, values))) {
            ok = false;
            if (mode === 'learning')
              queries.forEach((q, j) => {
                const w = witnesses[j];
                if (!values[j] || !w) return;
                const key = `q${j}:${[...w].sort().join(' ')}`;
                if (killedWitness.has(key)) return;
                killedWitness.add(key);
                const m = learned.length;
                const kill = `gl_kill(${m})`;
                learned.push(
                  ...killCopy(targetStatements[q.target]!, names, `gl_k${m}_`, kill, w),
                  `:- not gl_q(${j}), not ${kill}.`,
                );
                stats.learned++;
                progress = true;
              });
          }
        }

        // contracts: the candidate's relation against the allowed rows
        for (const c of contracts) {
          const t = getBlock(cand.project, c.contract.name, 'contract')!;
          const program = assembleGadget(cand.project, cand.gadget, t);
          const r = await cache.get(program, ports, block.name, engine, {
            rowLimit: limits.tableRows,
            timeoutMs: limits.explicitTimeoutMs,
            ...(signal ? { signal } : {}),
          });
          stats.solverCalls++;
          if (r.status !== 'ok' || !r.relation)
            throw new SynthError(
              `the relation of a candidate: ${r.message ?? r.status}`,
              r.status === 'unknown' ? 'unknown' : 'error',
              r.diagnostics,
            );
          const realised = r.relation.rows;
          const extra =
            c.contract.mode === 'complete'
              ? []
              : realised.filter((row) => !c.allowed.has(row.join(' ')));
          const have = new Set(realised.map((row) => row.join(' ')));
          const missing =
            c.contract.mode === 'sound' ? [] : c.rows.filter((row) => !have.has(row.join(' ')));
          if (extra.length || missing.length) ok = false;
          if (mode !== 'learning') continue;
          for (const row of extra.slice(0, 4)) {
            const lines = [
              ...row.map((a) => `:- not ${a}.`),
              ...['state', 'summary'].map((p) => `:- ${p}(X,Y), not gl_row(${p}(X,Y)).`),
              ...row.map((a) => `gl_row(${a}).`),
              '#defined gl_row/1.',
              witnessShow,
            ];
            const w = await solve({ program: `${program.text}\n${lines.join('\n')}`, models: 1 });
            if (w.status !== 'sat') continue;
            const atoms = w.models[0]!.filter((a) => {
              const x = parseTerm(a);
              return x.t === 'fun' && witness.has(x.name);
            });
            const key = `c${c.index}:${[...atoms].sort().join(' ')}`;
            if (killedWitness.has(key)) continue;
            killedWitness.add(key);
            const m = learned.length;
            const kill = `gl_kill(${m})`;
            learned.push(
              ...killCopy(targetStatements[c.index]!, names, `gl_k${m}_`, kill, atoms),
              `:- not ${kill}.`,
            );
            stats.learned++;
            progress = true;
          }
        }

        if (ok) {
          // the ordinary checks have the last word
          const named = withGadget(project, block, facts, block.name);
          let verified = true;
          for (const t of targets) {
            const b = named.project.byName.get(t.name) as Block;
            const r = await checkObject(named.project, b, engine, {
              limits,
              ...(signal ? { signal } : {}),
            });
            if (r.object.status !== 'verified') verified = false;
          }
          if (verified) {
            const name = opts.gadgetName ?? `${block.name}_found`;
            const text = gadgetText(block, facts, name);
            const elements = new Set<string>();
            for (const f of facts) {
              const t = parseTerm(f);
              if (t.t !== 'fun') continue;
              const d = problem.instanceSig.find(
                (x) => x.name === t.name && x.args.length === t.args.length,
              );
              t.args.forEach((a, i) => d?.args[i] === 'elem' && elements.add(showTerm(a)));
            }
            const rel = await cache.get(
              assembleGadget(named.project, named.gadget),
              ports,
              block.name,
              engine,
              {
                rowLimit: limits.tableRows,
                timeoutMs: limits.explicitTimeoutMs,
                ...(signal ? { signal } : {}),
              },
            );
            const gadget = {
              relation: rel.relation?.rows ?? [],
              text: `% found by synthesis ${block.name}: ${plural(n, 'inner element')}, ${plural(k, 'added fact')}; the smallest within its schema\n${text}`,
              facts,
              inner: n,
              added: k,
              elements: elements.size,
            };
            return result(
              'found',
              `found a gadget with ${plural(n, 'inner element')} and ${plural(k, 'added fact')}, the smallest within the schema (${plural(stats.candidates, 'candidate')}, ${plural(stats.learned, 'learned constraint')})`,
              gadget,
            );
          }
        }
        if (!progress) {
          // exclude this candidate (and only it, for this number of facts)
          const list = nogoods.get(k) ?? [];
          const body = [...added, ...kinds].map((a) =>
            kinds.includes(a) ? `gl_kind(${a})` : `gl_add(${a})`,
          );
          list.push(body.length ? `:- ${body.join(', ')}.` : ':- #true.');
          nogoods.set(k, list);
        }
      }
    }
    return result(
      'none',
      `no gadget within the schema: up to ${plural(block.inner.max, 'inner element')} and ${plural(block.maxFacts, 'added fact')} (${plural(stats.candidates, 'candidate')} tried)`,
    );
  } catch (e) {
    if (!(e instanceof SynthError)) throw e;
    diagnostics.push(...e.diagnostics);
    return result(e.status, e.message);
  }
}

/** The lines of the guess program that encode the targets: formulas, query copies, required rows. */
function setupLines(
  _problem: Problem,
  formulas: PF[],
  contracts: { index: number; contract: Contract; rows: string[][] }[],
  queries: Query[],
  targetStatements: ReturnType<typeof statementsOfText>[],
  names: ReadonlySet<string>,
): string[] {
  const lines: string[] = [];
  const counter = { n: 0 };
  if (queries.length) lines.push(`{ gl_q(0..${queries.length - 1}) }.`);
  for (const f of formulas) lines.push(`:- not ${encodePF(f, lines, counter)}.`);
  queries.forEach((q, j) => {
    const prefix = `gl_b${j}_`;
    const guard = `gl_q(${j})`;
    lines.push(...queryCopy(targetStatements[q.target]!, names, prefix, guard));
    q.literals.forEach((l, i) => {
      const text = renameIn(l.text, names, prefix);
      if (l.negate) {
        lines.push(`gl_b${j}_gl_n(${i}) :- ${text}.`);
        lines.push(`:- ${guard}, gl_b${j}_gl_n(${i}).`);
      } else lines.push(`:- ${guard}, not gl_b${j}_gl_l(${i}).`, `gl_b${j}_gl_l(${i}) :- ${text}.`);
    });
  });
  for (const c of contracts) {
    if (c.contract.mode === 'sound') continue;
    c.rows.forEach((row, r) => {
      const prefix = `gl_r${c.index}_${r}_`;
      lines.push(...queryCopy(targetStatements[c.index]!, names, prefix, '#true'));
      for (const a of row) lines.push(`:- not ${renameIn(a, names, prefix)}.`);
      for (const a of row) lines.push(`${prefix}gl_row(${a}).`);
      lines.push(`#defined ${prefix}gl_row/1.`);
      for (const p of ['state', 'summary'])
        lines.push(`:- ${prefix}${p}(X,Y), not ${prefix}gl_row(${p}(X,Y)).`);
    });
  }
  return lines;
}

/** The candidate facts of a size: the facts of the `use` predicates over the elements, and the kinds. */
function candidateSpace(
  problem: Problem,
  block: Synthesis,
  ports: string[],
  n: number,
  letter: string,
  fixed: ReadonlySet<string>,
) {
  const inner = Array.from({ length: n }, (_, k) => `${letter}(${k + 1})`);
  const elements = [...ports, ...inner];
  const ints = Array.from({ length: block.ints.hi - block.ints.lo + 1 }, (_, k) =>
    String(block.ints.lo + k),
  );
  const unary = problem.instanceSig.filter((d) => d.args.length === 1 && d.args[0] === 'elem');
  const usedKinds = unary.filter((d) => block.use.some((u) => u.name === d.name));
  const kindFacts: string[] = [];
  const lines: string[] = [];
  lines.push(...inner.map((e) => `gl_inner(${e}).`), '#defined gl_inner/1.');
  if (usedKinds.length) {
    for (const e of inner)
      lines.push(`1 { ${usedKinds.map((d) => `gl_kind(${d.name}(${e}))`).join('; ')} } 1.`);
    for (const d of usedKinds) lines.push(`${d.name}(E) :- gl_kind(${d.name}(E)).`);
  } else if (unary.length === 1) for (const e of inner) kindFacts.push(`${unary[0]!.name}(${e})`);
  const candidates: string[] = [];
  const men: string[] = [];
  const rules = viewOf(problem).rules;
  for (const u of block.use) {
    for (const d of problem.instanceSig.filter((x) => x.name === u.name)) {
      if (usedKinds.includes(d)) continue; // kinds of inner elements are chosen above
      const rule = rules.get(`${d.name}/${d.args.length}`);
      const undirected = rule?.kind === 'link' && !rule.directed;
      const domains = d.args.map((a) =>
        a === 'elem' ? elements : a === 'int' ? ints : (problem.sorts.get(a) ?? []).map(showTerm),
      );
      const tuples: string[][] = [[]];
      for (const dom of domains) {
        const next: string[][] = [];
        for (const t of tuples) for (const v of dom) next.push([...t, v]);
        tuples.splice(0, tuples.length, ...next);
        if (tuples.length > 5000)
          throw new SynthError(
            `\`use ${d.name}\` gives more than 5000 candidate facts; narrow the schema`,
          );
      }
      for (const t of tuples) {
        if (undirected) {
          const [i, j] = [rule.from, rule.to];
          if (compareTerms(parseTerm(t[i]!), parseTerm(t[j]!)) >= 0) continue;
        }
        const atom = showTerm(parseTerm(`${d.name}(${t.join(',')})`));
        if (fixed.has(atom)) continue;
        candidates.push(atom);
        d.args.forEach((a, k) => {
          if (a === 'elem' && inner.includes(t[k]!)) men.push(`gl_men(${atom},${t[k]}).`);
        });
      }
    }
  }
  if (candidates.length > 5000)
    throw new SynthError('more than 5000 candidate facts; narrow the schema');
  lines.push(...candidates.map((a) => `gl_cand(${a}).`), '#defined gl_cand/1. #defined gl_men/2.');
  lines.push('{ gl_add(A) : gl_cand(A) }.');
  for (const a of candidates) lines.push(`${a} :- gl_add(${a}).`);
  lines.push(...new Set(men));
  // every inner element occurs in an added fact; inner elements are ordered by how often
  lines.push('gl_used(E) :- gl_add(A), gl_men(A,E).');
  lines.push(':- gl_inner(E), not gl_used(E).');
  lines.push('gl_deg(E,D) :- gl_inner(E), D = #count { A : gl_add(A), gl_men(A,E) }.');
  for (let k = 1; k < n; k++)
    lines.push(`:- gl_deg(${inner[k - 1]},D1), gl_deg(${inner[k]},D2), D1 < D2.`);
  return { candidates, lines, kindFacts, inner };
}
