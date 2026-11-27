// Encodings you can trust (M14): known answers of `instance` blocks, and the
// program of a problem's `reference` decider.
//
// - `expect yes.`, `expect no.` and `expect count N.` in an instance block
//   state its answer. The check decides the instance with the encoding (the
//   quantified solver for quantified problems) and, for a count, enumerates
//   its solutions projected onto the witness signature. A mismatch is
//   Refuted, with the solution found or the count.
// - `reference { … }` in a problem is a second decider: plain clingo, which
//   may call Lua functions. Its program sees the sort facts, the instance
//   facts, and, when it holds a Lua script, a Lua table `instance` with the
//   facts by predicate, so a brute force in Lua can read the instance.
import type { AspEngine, SolveRequest } from '@gadgetlab/engine/api';
import { mapDiagnostics, ProgramBuilder, sortFacts, type AssembledProgram } from './assemble';
import { groundFacts } from './ground';
import { DEFAULT_LIMITS, type Limits } from './limits';
import {
  getBlock,
  isQuantified,
  type Instance,
  type KnownAnswer,
  type Problem,
  type Project,
  type ProjectDiagnostic,
} from './model';
import type { SolverCall } from './relation';
import { parseTerm, showTerm, type Term } from './term';
import { assembleDecision, decideInstance } from './witness';

/** The result of checking an instance's known answer. */
export interface KnownReport {
  expected: { answer?: 'yes' | 'no'; count?: number };
  /** The encoding's answer. */
  answer: 'yes' | 'no' | 'unknown' | 'error';
  /** The number of solutions, when a count was expected and could be computed. */
  count?: number;
  /** One solution, for painting, when the instance is a yes-instance of a plain problem. */
  witness?: string[];
}

export interface KnownResult {
  status: 'verified' | 'refuted' | 'unknown' | 'error';
  message: string;
  known: KnownReport;
  diagnostics: ProjectDiagnostic[];
  calls: SolverCall[];
  timeMs: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What an instance block's `expect` statements say, in words. */
export function knownText(k: KnownAnswer | KnownReport['expected']): string {
  const parts: string[] = [];
  if (k.answer) parts.push(`a ${k.answer}-instance`);
  if (k.count !== undefined) parts.push(plural(k.count, 'solution'));
  return parts.join(' with ');
}

/**
 * Checks the known answer of an instance block (M14): decides it, counts its
 * solutions if a count is expected, and compares.
 */
export async function checkKnownAnswer(
  project: Project,
  instance: Instance,
  engine: AspEngine,
  opts: { limits?: Partial<Limits>; signal?: AbortSignal } = {},
): Promise<KnownResult> {
  const started = performance.now();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const expected = {
    ...(instance.expect?.answer ? { answer: instance.expect.answer } : {}),
    ...(instance.expect?.count !== undefined ? { count: instance.expect.count } : {}),
  };
  const calls: SolverCall[] = [];
  const signal = opts.signal ? { signal: opts.signal } : {};
  const d = await decideInstance(project, instance, engine, {
    limits,
    record: calls,
    ...signal,
  });
  const known: KnownReport = {
    expected,
    answer: d.answer,
    ...(d.witness ? { witness: d.witness } : {}),
  };
  const result = (
    status: KnownResult['status'],
    message: string,
    diagnostics = d.diagnostics,
  ): KnownResult => ({
    status,
    message,
    known,
    diagnostics,
    calls,
    timeMs: performance.now() - started,
  });
  if (d.answer === 'error') return result('error', d.message ?? 'error');
  if (d.answer === 'unknown')
    return result('unknown', `deciding the instance: ${d.message ?? 'no result'}`);
  const wantYes =
    expected.answer ??
    (expected.count === undefined ? undefined : expected.count > 0 ? 'yes' : 'no');
  if (wantYes && d.answer !== wantYes)
    return result(
      'refuted',
      `expected ${knownText(expected)}, but the encoding says ${d.answer}` +
        (d.answer === 'yes' && d.witness
          ? `; a solution: ${d.witness.join(' ') || '(no witness atoms)'}`
          : ''),
    );
  if (expected.count !== undefined && d.answer === 'yes') {
    const problem = getBlock(project, instance.problem.name, 'problem')!;
    const r = await countSolutions(project, instance, problem, engine, limits, signal, calls);
    if (r.status !== 'ok') return result(r.status, r.message, [...d.diagnostics, ...r.diagnostics]);
    known.count = r.count;
    if (r.count !== expected.count)
      return result(
        'refuted',
        `expected ${plural(expected.count, 'solution')}, but the encoding has ${r.count}`,
      );
  } else if (expected.count === 0) known.count = 0;
  return result('verified', `${knownText(expected)}, as expected`);
}

async function countSolutions(
  project: Project,
  instance: Instance,
  problem: Problem,
  engine: AspEngine,
  limits: Limits,
  signal: { signal?: AbortSignal },
  calls: SolverCall[],
): Promise<
  | { status: 'ok'; count: number }
  | { status: 'unknown' | 'error'; message: string; diagnostics: ProjectDiagnostic[] }
> {
  const g = await groundFacts(project, instance, engine, {
    timeoutMs: limits.explicitTimeoutMs,
    ...signal,
  });
  if (g.status !== 'ok')
    return {
      status: g.status === 'unknown' ? 'unknown' : 'error',
      message: `\`facts\`: ${g.message ?? g.status}`,
      diagnostics: g.diagnostics,
    };
  const program = assembleDecision(
    problem,
    g.facts.map((f) => f.key),
    `facts of ${instance.name}`,
    instance.name,
  );
  const request: SolveRequest = {
    program: program.text,
    models: limits.tableRows,
    project: true,
    timeoutMs: limits.explicitTimeoutMs,
  };
  const r = await engine.solve(request, signal.signal);
  calls.push({
    label: 'count the solutions',
    program,
    request,
    outcome:
      r.status === 'sat' || r.status === 'unsat'
        ? { kind: 'query', satisfiable: r.status === 'sat' }
        : { kind: 'none', status: r.status },
    exact: true,
  });
  const diagnostics = mapDiagnostics(program, r.diagnostics, instance.name).filter(
    (x) => x.severity !== 'info',
  );
  if (r.status === 'error')
    return { status: 'error', message: 'clingo reported an error', diagnostics };
  if (r.status === 'unsat') return { status: 'ok', count: 0 };
  if (r.status === 'unknown' || !r.exhausted)
    return {
      status: 'unknown',
      message:
        r.status === 'unknown'
          ? 'counting the solutions timed out'
          : `more than ${limits.tableRows} solutions; the count stops at the table row limit`,
      diagnostics,
    };
  return { status: 'ok', count: r.models.length };
}

/** A Lua string literal. */
function luaString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
}

/** A ground term as a Lua value: integers as numbers, everything else as its clingo text. */
function luaValue(t: Term): string {
  if (t.t === 'num') return String(t.v);
  if (t.t === 'str') return luaString(t.v);
  return luaString(showTerm(t));
}

/**
 * The Lua prelude of a reference with a script: a global table `instance`
 * mapping each instance predicate name to a list of argument lists, in fact
 * order. Integers are Lua numbers; constants and compound terms are their
 * clingo text, as strings.
 */
export function luaInstance(problem: Problem, facts: string[]): string {
  const by = new Map<string, string[]>();
  for (const d of problem.instanceSig) if (!by.has(d.name)) by.set(d.name, []);
  for (const f of facts) {
    const t = parseTerm(f);
    if (t.t !== 'fun') continue;
    if (!by.has(t.name)) by.set(t.name, []);
    by.get(t.name)!.push(`{${t.args.map(luaValue).join(', ')}}`);
  }
  const fields = [...by].map(([name, rows]) => `  [${luaString(name)}] = {${rows.join(', ')}},`);
  return ['#script (lua)', 'instance = {', ...fields, '}', '#end.'].join('\n');
}

/** True if a problem's reference holds a Lua script. */
export function referenceUsesLua(problem: Problem): boolean {
  const sub = problem.subs.find((s) => s.name === 'reference');
  return sub !== undefined && /#script\s*\(\s*lua\s*\)/.test(sub.body);
}

/**
 * The program of a problem's reference decider on ground facts: sort facts,
 * the Lua prelude (if the reference holds a script), the reference, the
 * facts, and the projection onto the witness signature.
 */
export function assembleReference(
  problem: Problem,
  facts: string[],
  label: string,
  block?: string,
): AssembledProgram {
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem) || '%', problem.name);
  if (referenceUsesLua(problem))
    b.generated('the instance as a Lua table', luaInstance(problem, facts), problem.name);
  const sub = problem.subs.find((s) => s.name === 'reference');
  if (sub) b.sub(problem, sub);
  b.generated(
    label,
    problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ') +
      '\n' +
      (facts.map((f) => `${f}.`).join('\n') || '%'),
    block,
  );
  b.generated(
    'witness projection',
    problem.witnessSig.map((w) => `#defined ${w.name}/${w.args.length}.`).join(' ') +
      '\n#show.\n' +
      problem.witnessSig.map((w) => `#show ${w.name}/${w.args.length}.`).join(' '),
  );
  return b.build();
}

/**
 * The program of a problem's fragment encoding on whole ground facts, for the
 * sanity check that a fragment only drops constraints: sort facts, the
 * fragment, the facts, and the witness projection.
 */
export function assembleFragmentDecision(
  problem: Problem,
  facts: string[],
  label: string,
  block?: string,
): AssembledProgram | undefined {
  const sub = problem.subs.find((s) => s.name === 'fragment');
  if (!sub || isQuantified(problem)) return undefined;
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem) || '%', problem.name);
  b.sub(problem, sub);
  b.generated(
    label,
    [
      '#defined port/1.',
      ...problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`),
    ].join(' ') +
      '\n' +
      (facts.map((f) => `${f}.`).join('\n') || '%'),
    block,
  );
  b.generated(
    'witness projection',
    problem.witnessSig.map((w) => `#defined ${w.name}/${w.args.length}.`).join(' ') +
      '\n#show.\n' +
      problem.witnessSig.map((w) => `#show ${w.name}/${w.args.length}.`).join(' '),
  );
  return b.build();
}
