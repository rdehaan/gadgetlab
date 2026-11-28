// Reductions (spec §6). The `rules` block of a reduction sees a source
// instance as facts, plus the sort facts of both problems, and has exactly
// one answer set. The tool reads from it
//   place(G, I)               instance I of gadget G in the target instance
//   glue((I1,P1), (I2,P2))    identify two ports
//   param(I, K, V)            a parameter value for an instance
//   out(F)                    add fact F to the target instance verbatim
// Expansion then flattens exactly as for a composite (spec §5). The abstract
// reading replaces each placed gadget by its relation and adds the
// reduction's `accept` block; the `out` facts are an implicit `self` child,
// as a composite's own facts are.
import { abstractComposition, SELF, selfChildOf, TableIds, type AbstractChild } from './abstract';
import { mapDiagnostics, ProgramBuilder, sortFacts, type AssembledProgram } from './assemble';
import { relOptions, representativeRelation } from './compose';
import { firedAtoms, probesOf } from './coverage';
import { flattenPlaced, type FlatHost, type Flattened } from './flatten';
import { getBlock, isQuantified, type Problem, type Project, type Reduction } from './model';
import {
  ComposeError,
  partsDiag,
  readParts,
  type ComposeContext,
  type GroundParts,
  type Host,
} from './parts';
import type { Relation } from './relation';
import { fun, parseTerm, showTerm, type Term } from './term';

type Fact = Extract<Term, { t: 'fun' }>;

export const RULES_SHOW = [
  '#defined place/2. #defined glue/2. #defined param/3. #defined out/1.',
  '#show place/2. #show glue/2. #show param/3. #show out/1.',
].join('\n');

/** The source and target problems of a reduction, or a ComposeError. */
export function reductionProblems(
  project: Project,
  red: Reduction,
): { source: Problem; target: Problem } {
  const source = getBlock(project, red.source.name, 'problem');
  const target = getBlock(project, red.target.name, 'problem');
  if (!source) throw new ComposeError(`unknown problem \`${red.source.name}\``);
  if (!target) throw new ComposeError(`unknown problem \`${red.target.name}\``);
  return { source, target };
}

export function reductionHost(red: Reduction): Host {
  return {
    name: red.name,
    block: red,
    sub: 'rules',
    problem: red.target.name,
    ports: [],
    own: '`out`',
  };
}

/** The sort facts of both problems of a reduction, without repeating a shared sort. */
export function bothSortFacts(b: ProgramBuilder, source: Problem, target: Problem): void {
  b.generated(`sort facts of ${source.name}`, sortFacts(source) || '%', source.name);
  if (target !== source)
    b.generated(`sort facts of ${target.name}`, sortFacts(target) || '%', target.name);
}

/** Ground facts as generated lines, with `#defined` for the predicates of a signature. */
export function factLines(problem: Problem, facts: string[]): string {
  return (
    problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ') +
    '\n' +
    (facts.map((f) => `${f}.`).join('\n') || '%')
  );
}

/** The program that grounds `rules` on a source instance. */
export function assembleRules(
  project: Project,
  red: Reduction,
  source: string[],
  probes = false,
): AssembledProgram {
  const problems = reductionProblems(project, red);
  const b = new ProgramBuilder();
  bothSortFacts(b, problems.source, problems.target);
  b.generated('source instance', factLines(problems.source, source), red.name);
  const rules = red.subs.find((s) => s.name === 'rules');
  if (rules) b.sub(red, rules);
  b.generated('rules projection', RULES_SHOW);
  if (rules && probes)
    b.generated('coverage probes: which rules fire on this instance', probesOf(rules).lines);
  return b.build();
}

export interface RulesOptions {
  timeoutMs?: number;
  /** M19: called with the numbers of the rules that fired (see coverage.ts). */
  onFired?: (fired: number[]) => void;
}

/**
 * Grounds the `rules` block on a source instance and reads its placements,
 * glue, parameter values and `out` facts. Throws a ComposeError with lint
 * codes when the answer set is not unique (L06) or names unknown things (L07, L08).
 */
export async function groundRules(
  red: Reduction,
  source: string[],
  ctx: ComposeContext,
  opts: RulesOptions = {},
): Promise<GroundParts> {
  const host = reductionHost(red);
  const program = assembleRules(ctx.project, red, source, Boolean(opts.onFired));
  const r = await ctx.engine.solve(
    {
      program: program.text,
      models: 2,
      timeoutMs: opts.timeoutMs ?? ctx.limits.explicitTimeoutMs,
    },
    ctx.signal,
  );
  const diagnostics = mapDiagnostics(program, r.diagnostics, red.name).filter(
    (d) => d.severity !== 'info',
  );
  if (r.status === 'error')
    throw new ComposeError(
      `clingo reported an error in \`rules\` of \`${red.name}\``,
      'error',
      diagnostics,
    );
  if (r.status === 'unknown')
    throw new ComposeError(
      ctx.signal?.aborted ? 'cancelled' : `grounding \`rules\` of \`${red.name}\` timed out`,
      'unknown',
      diagnostics,
    );
  if (r.status === 'unsat' || r.models.length !== 1) {
    const m = `\`rules\` of \`${red.name}\` has ${
      r.models.length > 1 ? 'several answer sets' : 'no answer set'
    } on this instance; it must have exactly one`;
    throw new ComposeError(m, 'error', [...diagnostics, partsDiag(host, 'L06', m)]);
  }
  const { fired, rest } = firedAtoms(r.models[0]!);
  opts.onFired?.(fired);
  return readParts(ctx.project, host, rest.map(parseTerm), program);
}

/** The `out` facts of ground rules, checked against the target's instance signature (L05). */
export function outFacts(red: Reduction, target: Problem, parts: GroundParts): Fact[] {
  const host = reductionHost(red);
  const facts: Fact[] = [];
  for (const f of parts.out) {
    const decl =
      f.t === 'fun' &&
      !f.neg &&
      target.instanceSig.find((d) => d.name === f.name && d.args.length === f.args.length);
    if (!decl) {
      const m = `\`out(${showTerm(f)})\`: \`${showTerm(f)}\` is not a fact over the instance signature of \`${target.name}\``;
      throw new ComposeError(m, 'error', [partsDiag(host, 'L05', m)]);
    }
    facts.push(f as Fact);
  }
  return facts;
}

export interface Expansion {
  parts: GroundParts;
  /** The target instance: flattened facts, provenance and element names. */
  flat: Flattened;
  /** The `out` facts, as written by the rules. */
  out: Fact[];
}

function flatHost(red: Reduction, target: Problem): FlatHost {
  return { name: red.name, problem: target, ports: [], own: '`out`' };
}

/**
 * Expands a reduction on a source instance (spec §6, "Expansion"): grounds
 * the rules, then flattens as for a composite. Fails with the list of stubs
 * when a placed gadget needs an unimplemented stub.
 */
export async function expand(
  red: Reduction,
  source: string[],
  ctx: ComposeContext,
  opts: RulesOptions & { parts?: GroundParts } = {},
): Promise<Expansion> {
  const { target } = reductionProblems(ctx.project, red);
  const parts = opts.parts ?? (await groundRules(red, source, ctx, opts));
  const out = outFacts(red, target, parts);
  const flat = await flattenPlaced(flatHost(red, target), parts, out, ctx, [red.name]);
  return { parts, flat, out };
}

export interface AbstractTarget {
  program: AssembledProgram;
  /** The stubs whose contracts stand in for placed gadgets. */
  stubs: string[];
  /** The placed instances, printed, plus `self` when there are `out` facts. */
  instances: string[];
  /** M19: the relation tables by identifier, with the gadget and parameters they stand for (not `self`). */
  tables: Map<string, { gadget: string; params: Record<string, number>; relation: Relation }>;
}

/**
 * The contract-level program of a reduction's image (spec §6, abstract
 * mode): the program of spec §5 over the placed gadgets, plus the `accept`
 * block, which sees the source instance, `place/2`, `out/1` and `child/2`.
 * An answer set, projected onto `child/2`, is one chosen interface state per
 * placed gadget.
 */
export async function abstractTarget(
  red: Reduction,
  source: string[],
  parts: GroundParts,
  ctx: ComposeContext,
): Promise<AbstractTarget> {
  const problems = reductionProblems(ctx.project, red);
  if (isQuantified(problems.target))
    throw new ComposeError(
      `abstract mode is not available for the quantified target \`${problems.target.name}\``,
    );
  const out = outFacts(red, problems.target, parts);
  const ids = new TableIds();
  const children: AbstractChild[] = [];
  const stubs = new Set<string>();
  const tables: AbstractTarget['tables'] = new Map();
  for (const place of parts.places) {
    const rep = await representativeRelation(place.gadget, place.params, ctx, [red.name]);
    for (const s of rep.stubs) stubs.add(s);
    const table = ids.id(place.gadget.name, place.params);
    tables.set(table, { gadget: place.gadget.name, params: place.params, relation: rep.relation });
    children.push({ inst: place.inst, table, relation: rep.relation });
  }
  const self = await selfChildOf(flatHost(red, problems.target), out, {}, parts, ctx);
  if (self) {
    const r = await ctx.relations.get(
      self.program,
      self.ports.map(showTerm),
      red.name,
      ctx.engine,
      relOptions(ctx),
    );
    if (r.status !== 'ok')
      throw new ComposeError(
        `the \`out\` facts of \`${red.name}\` (the \`self\` child): ${r.message}`,
        r.status,
        r.diagnostics,
      );
    children.push({ inst: fun(SELF), table: 'gl_self', relation: r.relation! });
  }
  const b = new ProgramBuilder();
  bothSortFacts(b, problems.source, problems.target);
  b.generated('source instance', factLines(problems.source, source), red.name);
  b.generated(
    `placements and \`out\` facts of ${red.name}`,
    [
      '#defined place/2. #defined out/1.',
      ...parts.places.map((p) => `place(${p.gadget.name},${p.key}).`),
      ...out.map((f) => `out(${showTerm(f)}).`),
    ].join('\n'),
    red.name,
  );
  abstractComposition(b, { name: red.name, ports: [] }, parts, children, self);
  const accept = red.subs.find((s) => s.name === 'accept');
  if (accept) b.sub(red, accept);
  b.generated('projection onto the chosen interface states', '#defined child/2.\n#show child/2.');
  return {
    program: b.build(),
    stubs: [...stubs].sort(),
    instances: children.map((c) => showTerm(c.inst)),
    tables,
  };
}
