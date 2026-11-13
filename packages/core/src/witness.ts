// Witnesses for the canvas overlay (spec §8): the witness browser paints the
// witnesses of one relation row, and explore mode shows which witness values
// remain possible (brave consequences) and which are forced (cautious
// consequences) under the user's pins (spec §4, "Explore queries").
import type { AspEngine, SolveRequest } from '@gadgetlab/engine/api';
import {
  assembleGadget,
  mapDiagnostics,
  ProgramBuilder,
  sortFacts,
  type AssembledProgram,
} from './assemble';
import { paramValues, problemOf, type FactBlock } from './ground';
import { DEFAULT_LIMITS } from './limits';
import {
  isQuantified,
  type Gadget,
  type Instance,
  type Problem,
  type Project,
  type ProjectDiagnostic,
} from './model';
import { assembleFlattened, flatten } from './flatten';
import { ComposeError, composeContext } from './parts';
import { canonicalRows } from './relation';
import { parseTerm, showTerm, TermError } from './term';

/** How many witnesses the browser fetches for one row. */
export const WITNESS_BROWSE = 24;

export interface WitnessOptions {
  count?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  params?: Record<string, number>;
}

export interface WitnessResult {
  status: 'ok' | 'none' | 'unknown' | 'error';
  /** Each witness: its witness atoms, canonical and sorted. */
  witnesses: string[][];
  /** True if these are all the witnesses there are. */
  complete: boolean;
  message?: string;
  diagnostics: ProjectDiagnostic[];
  program?: AssembledProgram;
  request?: SolveRequest;
}

/** Appends generated lines to an assembled program. */
export function extendProgram(
  base: AssembledProgram,
  lines: string[],
  label: string,
  block: string,
): AssembledProgram {
  const baseLines = base.text.split('\n').slice(0, -1);
  return {
    text: [...baseLines, ...lines].join('\n') + '\n',
    origins: [
      ...base.origins.slice(0, baseLines.length),
      ...lines.map(() => ({ kind: 'generated' as const, label, block })),
    ],
    consts: base.consts,
  };
}

const witnessShow = (problem: Problem) =>
  problem.witnessSig.map((w) => `#show ${w.name}/${w.args.length}.`).join(' ');

/**
 * The program that decides an instance (spec §2): sort facts, the problem's
 * full encoding, the facts, and the projection onto the witness signature.
 */
export function assembleInstance(project: Project, instance: Instance): AssembledProgram {
  const problem = problemOf(project, instance);
  if (!problem)
    throw new Error(
      `instance \`${instance.name}\` refers to unknown problem \`${instance.problem.name}\``,
    );
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  const encoding = problem.subs.find((s) => s.name === 'encoding');
  if (encoding) b.sub(problem, encoding);
  const facts = instance.subs.find((s) => s.name === 'facts');
  if (facts) b.sub(instance, facts);
  b.generated('witness projection', witnessProjection(problem));
  return b.build();
}

const witnessProjection = (problem: Problem) =>
  problem.witnessSig.map((w) => `#defined ${w.name}/${w.args.length}.`).join(' ') +
  '\n#show.\n' +
  witnessShow(problem);

/**
 * The program that decides a set of ground facts as an instance of a
 * problem: sort facts, the full encoding, the facts, and the projection onto
 * the witness signature. Used for the source and target instances of a test.
 */
export function assembleDecision(
  problem: Problem,
  facts: string[],
  label: string,
  block?: string,
): AssembledProgram {
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  const encoding = problem.subs.find((s) => s.name === 'encoding');
  if (encoding) b.sub(problem, encoding);
  b.generated(
    label,
    problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ') +
      '\n' +
      (facts.map((f) => `${f}.`).join('\n') || '%'),
    block,
  );
  b.generated('witness projection', witnessProjection(problem));
  return b.build();
}

/** A ground atom, checked and printed canonically; throws on anything else. */
export function groundAtom(text: string): string {
  let t;
  try {
    t = parseTerm(text);
  } catch (e) {
    if (!(e instanceof TermError)) throw e;
    throw new Error(`\`${text}\` is not a ground atom: ${e.message}`, { cause: e });
  }
  if (t.t !== 'fun' || t.name === '') throw new Error(`\`${text}\` is not a ground atom`);
  return showTerm(t);
}

const isInterface = (atom: string) => /^(state|summary)\(/.test(atom);

async function enumerate(
  program: AssembledProgram,
  block: string,
  engine: AspEngine,
  opts: WitnessOptions,
  consts: Record<string, number>,
): Promise<WitnessResult> {
  const count = opts.count ?? WITNESS_BROWSE;
  const request: SolveRequest = {
    program: program.text,
    consts,
    models: count + 1,
    project: true,
    timeoutMs: opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs,
  };
  const r = await engine.solve(request, opts.signal);
  const diagnostics = mapDiagnostics(program, r.diagnostics, block).filter(
    (d) => d.severity !== 'info',
  );
  const base = { diagnostics, program, request, witnesses: [] as string[][], complete: false };
  if (r.status === 'error')
    return { ...base, status: 'error', message: 'clingo reported an error' };
  if (r.status === 'unknown')
    return {
      ...base,
      status: 'unknown',
      message: opts.signal?.aborted ? 'cancelled' : 'timed out',
    };
  if (r.status === 'unsat' || r.models.length === 0)
    return { ...base, status: 'none', complete: true, message: 'no witness' };
  const witnesses = canonicalRows(
    r.models.slice(0, count).map((m) => m.filter((a) => !isInterface(a))),
  );
  return { ...base, status: 'ok', witnesses, complete: r.models.length <= count && r.exhausted };
}

/**
 * Witnesses of one row of a gadget's interface relation: answer sets whose
 * interface atoms are exactly the row's, projected onto the witness
 * signature. For a composite, the witnesses are those of its flattened facts
 * (spec §5), over the flattened element names.
 */
export async function rowWitnesses(
  project: Project,
  gadget: Gadget,
  row: string[],
  engine: AspEngine,
  opts: WitnessOptions = {},
): Promise<WitnessResult> {
  const problem = problemOf(project, gadget);
  const fail = (message: string, diagnostics: ProjectDiagnostic[] = []): WitnessResult => ({
    status: 'error',
    witnesses: [],
    complete: false,
    diagnostics,
    message,
  });
  if (!problem || gadget.variant === 'stub')
    return fail('a stub has no witnesses: it has no facts');
  let base: AssembledProgram;
  if (gadget.variant === 'composite') {
    const ctx = composeContext(project, engine, {
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.timeoutMs ? { limits: { explicitTimeoutMs: opts.timeoutMs } } : {}),
    });
    try {
      const params = paramValues(gadget, opts.params);
      base = assembleFlattened(ctx, gadget, await flatten(gadget, params, ctx), params);
    } catch (e) {
      if (!(e instanceof ComposeError)) throw e;
      return fail(e.message, e.diagnostics);
    }
  } else base = assembleGadget(project, gadget);
  const atoms = row.map(groundAtom);
  const lines = [
    '#defined gl_keep/1.',
    ...atoms.map((a) => `gl_keep(${a}). :- not ${a}.`),
    ':- state(P,V), not gl_keep(state(P,V)).',
    ':- summary(K,V), not gl_keep(summary(K,V)).',
    witnessShow(problem),
  ].filter((l) => l !== '');
  const program = extendProgram(base, lines, 'row of the relation', gadget.name);
  return enumerate(program, gadget.name, engine, opts, paramValues(gadget, opts.params));
}

/** Solutions of an instance, projected onto the witness signature. */
export async function instanceWitnesses(
  project: Project,
  instance: Instance,
  engine: AspEngine,
  opts: WitnessOptions = {},
): Promise<WitnessResult> {
  const problem = problemOf(project, instance);
  const fail = (message: string): WitnessResult => ({
    status: 'error',
    witnesses: [],
    complete: false,
    diagnostics: [],
    message,
  });
  if (!problem) return fail(`unknown problem \`${instance.problem.name}\``);
  if (isQuantified(problem))
    return fail('instances of quantified problems are decided from milestone 7 on');
  return enumerate(assembleInstance(project, instance), instance.name, engine, opts, {});
}

/** A pinned literal of explore mode: a ground witness or interface atom, required true or false. */
export interface Pin {
  atom: string;
  negated?: boolean;
}

export interface ExploreResult {
  status: 'ok' | 'unsat' | 'unknown' | 'error';
  /** Atoms true in some solution that satisfies the pins. */
  possible: string[];
  /** Atoms true in every such solution. */
  forced: string[];
  message?: string;
  diagnostics: ProjectDiagnostic[];
  programs: { label: string; program: AssembledProgram; request: SolveRequest }[];
}

/** The program explore mode solves: the block's program, the pins, and the witness projection. */
export function assembleExplore(project: Project, block: FactBlock, pins: Pin[]): AssembledProgram {
  const problem = problemOf(project, block);
  if (!problem) throw new Error(`unknown problem \`${block.problem.name}\``);
  const base =
    block.kind === 'gadget' ? assembleGadget(project, block) : assembleInstance(project, block);
  const lines = pins.map((p) => `:- ${p.negated ? '' : 'not '}${groundAtom(p.atom)}.`);
  if (block.kind === 'gadget') lines.push(witnessShow(problem));
  return extendProgram(
    base,
    lines.filter((l) => l !== ''),
    'pins of explore mode',
    block.name,
  );
}

/**
 * Explore mode (spec §4): the brave and the cautious consequences of the
 * block's program under the pins, over witness and interface atoms.
 */
export async function explore(
  project: Project,
  block: FactBlock,
  pins: Pin[],
  engine: AspEngine,
  opts: Omit<WitnessOptions, 'count'> = {},
): Promise<ExploreResult> {
  const out: ExploreResult = {
    status: 'ok',
    possible: [],
    forced: [],
    diagnostics: [],
    programs: [],
  };
  const problem = problemOf(project, block);
  if (!problem)
    return { ...out, status: 'error', message: `unknown problem \`${block.problem.name}\`` };
  if (block.kind === 'instance' && isQuantified(problem))
    return {
      ...out,
      status: 'error',
      message: 'instances of quantified problems are decided from milestone 7 on',
    };
  const program = assembleExplore(project, block, pins);
  for (const mode of ['brave', 'cautious'] as const) {
    const request: SolveRequest = {
      program: program.text,
      consts: paramValues(block, opts.params),
      models: 0,
      enumMode: mode,
      timeoutMs: opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs,
    };
    out.programs.push({ label: `${mode} consequences`, program, request });
    const r = await engine.solve(request, opts.signal);
    if (mode === 'brave')
      out.diagnostics = mapDiagnostics(program, r.diagnostics, block.name).filter(
        (d) => d.severity !== 'info',
      );
    if (r.status === 'error')
      return { ...out, status: 'error', message: 'clingo reported an error' };
    if (r.status === 'unknown')
      return {
        ...out,
        status: 'unknown',
        message: opts.signal?.aborted ? 'cancelled' : 'timed out',
      };
    if (r.status === 'unsat')
      return { ...out, status: 'unsat', message: 'no solution satisfies the pins' };
    const atoms = canonicalRows([r.models[0] ?? []])[0] ?? [];
    if (mode === 'brave') out.possible = atoms;
    else out.forced = atoms;
  }
  return out;
}
