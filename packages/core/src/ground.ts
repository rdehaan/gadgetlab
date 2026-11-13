// The ground facts of a concrete gadget or an instance (spec §8, "Text and
// canvas synchronisation", rule 1): what the canvas and the fact table show.
// Each fact records the fact statements that produce it; a fact produced by
// no fact statement comes from a rule and is locked on the canvas (rule 4).
import type { AspEngine } from '@gadgetlab/engine/api';
import { mapDiagnostics, ProgramBuilder, sortFacts, type AssembledProgram } from './assemble';
import { DEFAULT_LIMITS } from './limits';
import { statementsOf } from './lint';
import {
  getBlock,
  type Gadget,
  type Instance,
  type Problem,
  type Project,
  type ProjectDiagnostic,
} from './model';
import { compareTerms, num, parseTerm, showTerm, type Term } from './term';

/** A block with a `facts` sub-block that the canvas can draw. */
export type FactBlock = Gadget | Instance;

export function isFactBlock(b: { kind: string; variant?: string } | undefined): b is FactBlock {
  return b?.kind === 'instance' || (b?.kind === 'gadget' && b.variant === 'concrete');
}

export interface GroundFact {
  /** The fact as clingo prints it, such as `edge(a,x)`. */
  key: string;
  atom: Extract<Term, { t: 'fun' }>;
  pred: string;
  /** The arguments, printed. */
  args: string[];
  /** Indices of the fact statements of the `facts` sub-block that produce it. */
  statements: number[];
  /** Produced by no fact statement: it comes from a rule, and cannot be edited. */
  derived: boolean;
}

export interface GroundResult {
  status: 'ok' | 'error' | 'unknown' | 'unsat' | 'ambiguous';
  facts: GroundFact[];
  message?: string;
  diagnostics: ProjectDiagnostic[];
  /** False when every statement is a ground fact and no solver call was needed. */
  viaSolver: boolean;
  program?: AssembledProgram;
}

export interface GroundOptions {
  /** Parameter values overriding the gadget's defaults. */
  params?: Record<string, number>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function problemOf(project: Project, block: FactBlock): Problem | undefined {
  return getBlock(project, block.problem.name, 'problem');
}

/** The parameter values of a block: a gadget's defaults, overridden by `params`. */
export function paramValues(
  block: FactBlock,
  params?: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (block.kind === 'gadget') for (const p of block.params) out[p.name] = p.value;
  return { ...out, ...params };
}

/** Replaces parameter constants by their values, as `-c name=value` does. */
export function substituteParams(t: Term, params: Record<string, number>): Term {
  if (t.t !== 'fun') return t;
  if (t.args.length === 0 && !t.neg && Object.hasOwn(params, t.name)) return num(params[t.name]!);
  return { ...t, args: t.args.map((a) => substituteParams(a, params)) };
}

function declared(problem: Problem, atom: Term): atom is Extract<Term, { t: 'fun' }> {
  return (
    atom.t === 'fun' &&
    !atom.neg &&
    problem.instanceSig.some((d) => d.name === atom.name && d.args.length === atom.args.length)
  );
}

/** The atoms each fact statement produces, by statement index; undefined for other statements. */
export function statementAtoms(
  block: FactBlock,
  params: Record<string, number>,
): (Term[] | undefined)[] {
  const sub = block.subs.find((s) => s.name === 'facts');
  if (!sub) return [];
  return statementsOf(sub).map((st) =>
    st.kind === 'fact' ? st.atoms!.map((a) => substituteParams(a, params)) : undefined,
  );
}

function collect(problem: Problem, perStatement: (Term[] | undefined)[]): Map<string, GroundFact> {
  const out = new Map<string, GroundFact>();
  perStatement.forEach((atoms, k) => {
    for (const atom of atoms ?? []) {
      if (!declared(problem, atom)) continue;
      const key = showTerm(atom);
      const f = out.get(key);
      if (f) {
        if (!f.statements.includes(k)) f.statements.push(k);
      } else {
        out.set(key, {
          key,
          atom,
          pred: atom.name,
          args: atom.args.map(showTerm),
          statements: [k],
          derived: false,
        });
      }
    }
  });
  return out;
}

/**
 * The ground facts read from the text alone. This is exact when every
 * statement of the `facts` sub-block is a ground fact; otherwise it returns
 * undefined and clingo must ground the block.
 */
export function factsFromText(
  problem: Problem,
  block: FactBlock,
  params?: Record<string, number>,
): GroundFact[] | undefined {
  const per = statementAtoms(block, paramValues(block, params));
  if (per.some((a) => a === undefined)) return undefined;
  return [...collect(problem, per).values()];
}

/** The program that grounds a `facts` sub-block: sort facts, port facts, the body, and the projection. */
export function assembleFacts(project: Project, block: FactBlock): AssembledProgram {
  const problem = problemOf(project, block);
  if (!problem)
    throw new Error(`\`${block.name}\` refers to unknown problem \`${block.problem.name}\``);
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  if (block.kind === 'gadget') {
    b.generated(
      `port facts of ${block.name}`,
      '#defined port/1. ' + block.ports.map((p) => `port(${p.key}).`).join(' '),
      block.name,
    );
  }
  const facts = block.subs.find((s) => s.name === 'facts');
  if (facts) b.sub(block, facts);
  b.generated(
    'instance projection',
    problem.instanceSig
      .map((d) => `#defined ${d.name}/${d.args.length}. #show ${d.name}/${d.args.length}.`)
      .join('\n') || '#show.',
  );
  return b.build(paramValues(block));
}

/** Grounds the `facts` sub-block of a block, with clingo when it holds more than ground facts. */
export async function groundFacts(
  project: Project,
  block: FactBlock,
  engine: AspEngine,
  opts: GroundOptions = {},
): Promise<GroundResult> {
  const problem = problemOf(project, block);
  if (!problem) {
    return {
      status: 'error',
      facts: [],
      message: `unknown problem \`${block.problem.name}\``,
      diagnostics: [],
      viaSolver: false,
    };
  }
  const params = paramValues(block, opts.params);
  const direct = factsFromText(problem, block, opts.params);
  if (direct) return { status: 'ok', facts: direct, diagnostics: [], viaSolver: false };

  const program = assembleFacts(project, block);
  const r = await engine.solve(
    {
      program: program.text,
      consts: params,
      models: 2,
      timeoutMs: opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs,
    },
    opts.signal,
  );
  const diagnostics = mapDiagnostics(program, r.diagnostics, block.name).filter(
    (d) => d.severity !== 'info',
  );
  const base = { facts: [] as GroundFact[], diagnostics, viaSolver: true, program };
  if (r.status === 'error')
    return { ...base, status: 'error', message: 'clingo reported an error in `facts`' };
  if (r.status === 'unknown')
    return {
      ...base,
      status: 'unknown',
      message: opts.signal?.aborted ? 'cancelled' : 'grounding `facts` timed out',
    };
  if (r.status === 'unsat' || r.models.length === 0)
    return { ...base, status: 'unsat', message: 'the `facts` block has no answer set' };
  if (r.models.length > 1) {
    return {
      ...base,
      status: 'ambiguous',
      message: 'the `facts` block has several answer sets, so there is no single fact set to draw',
    };
  }
  const known = collect(problem, statementAtoms(block, params));
  const facts: GroundFact[] = [];
  const derived: GroundFact[] = [];
  const seen = new Set<string>();
  for (const text of r.models[0]!) {
    const atom = parseTerm(text);
    const key = showTerm(atom);
    if (seen.has(key) || !declared(problem, atom)) continue;
    seen.add(key);
    const f = known.get(key);
    if (f) continue;
    derived.push({
      key,
      atom,
      pred: atom.name,
      args: atom.args.map(showTerm),
      statements: [],
      derived: true,
    });
  }
  // facts written as statements keep their order in the text; derived facts follow, sorted
  for (const f of known.values()) if (seen.has(f.key)) facts.push(f);
  derived.sort((a, b) => compareTerms(a.atom, b.atom));
  return { ...base, status: 'ok', facts: [...facts, ...derived] };
}
