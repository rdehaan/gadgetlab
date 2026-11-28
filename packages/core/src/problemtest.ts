// Tests on a problem (M14): `test <name> on <problem> { … }` decides every
// instance of the family with the problem's encoding and with its
// `reference`, and fails where they disagree. With `expect parsimonious.` it
// also compares the numbers of solutions, projected onto the witness
// signature. It reuses the family machinery of tests on reductions: the
// generator, `instances from`, `limit`, `sample`, `timeout`, the instance
// table and its summary.
//
// Sanity checks run on the same family and are reported as warnings in the
// message, never as failures:
// - the encoding never said no, or never said yes;
// - a witness predicate was never true in any solution;
// - with a `fragment`: an instance where the fragment has no solution but the
//   encoding has one (a fragment may only drop constraints, never add them).
import type { SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import { mapDiagnostics, type AssembledProgram } from './assemble';
import { assembleFragmentDecision, assembleReference } from './known';
import { isQuantified, type Problem, type Test } from './model';
import { ComposeError, type ComposeContext } from './parts';
import { decideQuantified, factsPart } from './quantified';
import type { SolverCall } from './relation';
import { parseTerm, showTerm } from './term';
import {
  balanceFamily,
  familyNotes,
  generateInstances,
  summarise,
  testOptions,
  type Answer,
  type Family,
  type InstanceRow,
  type RunTestOptions,
  type TestResult,
} from './testrun';
import { assembleDecision } from './witness';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Elements of a fact set, by the problem's instance signature. */
function elements(problem: Problem, facts: string[]): number {
  const out = new Set<string>();
  for (const f of facts) {
    const t = parseTerm(f);
    if (t.t !== 'fun') continue;
    const decl = problem.instanceSig.find(
      (d) => d.name === t.name && d.args.length === t.args.length,
    );
    t.args.forEach((a, k) => {
      if (decl?.args[k] === 'elem') out.add(showTerm(a));
    });
  }
  return out.size;
}

/** What one instance of a test on a problem adds to the sanity checks. */
interface Sanity {
  /** Witness predicates (`name/arity`) true in some solution. */
  seen: Set<string>;
  /** Instances where the fragment says no and the encoding yes. */
  fragment: number[];
}

/** Runs the encoding and the reference on one instance. */
async function runOne(
  test: Test,
  problem: Problem,
  ctx: ComposeContext,
  opts: ReturnType<typeof testOptions>,
  index: number,
  instance: { facts: string[]; name?: string },
  sanity: Sanity,
  record?: SolverCall[],
): Promise<InstanceRow> {
  const started = performance.now();
  const { facts } = instance;
  const row: InstanceRow = {
    index,
    facts,
    ...(instance.name ? { name: instance.name } : {}),
    source: 'unknown',
    sourceSize: { elements: elements(problem, facts), facts: facts.length },
    outcome: 'pass',
    failures: [],
    mapChecks: 0,
    timeMs: 0,
  };
  const done = (outcome?: InstanceRow['outcome'], note?: string): InstanceRow => {
    if (outcome) row.outcome = outcome;
    else if (row.failures.some((f) => f.kind === 'error')) row.outcome = 'error';
    else if (row.failures.length) row.outcome = 'fail';
    if (note) row.note = row.note ? `${row.note}; ${note}` : note;
    row.timeMs = performance.now() - started;
    return row;
  };
  const solve = async (
    label: string,
    program: AssembledProgram,
    request: Omit<SolveRequest, 'program'>,
  ): Promise<SolveResult> => {
    const full: SolveRequest = { program: program.text, timeoutMs: opts.timeoutMs, ...request };
    const r = await ctx.engine.solve(full, ctx.signal);
    record?.push({
      label,
      program,
      request: full,
      outcome:
        r.status === 'sat' || r.status === 'unsat'
          ? { kind: 'query', satisfiable: r.status === 'sat' }
          : { kind: 'none', status: r.status },
      exact: true,
    });
    return r;
  };
  const answerOf = (r: SolveResult): Answer =>
    r.status === 'sat' ? 'yes' : r.status === 'unsat' ? 'no' : 'unknown';
  const errorText = (r: SolveResult, program: AssembledProgram, what: string) => {
    const d = mapDiagnostics(program, r.diagnostics, problem.name).find(
      (x) => x.severity === 'error',
    );
    return `clingo reported an error in ${what}${d ? `: ${d.message}` : ''}`;
  };
  const count = async (label: string, program: AssembledProgram) => {
    const r = await solve(label, program, { models: 0, project: true });
    if (r.status === 'unsat') return 0;
    if (r.status === 'sat' && r.exhausted) return r.models.length;
    return undefined;
  };

  // 1. the encoding
  const encoding = assembleDecision(problem, facts, 'instance', test.name);
  if (isQuantified(problem)) {
    const calls: SolverCall[] = [];
    const q = await decideQuantified(problem, factsPart(facts, 'instance', test.name), ctx.engine, {
      timeoutMs: opts.timeoutMs,
      budget: ctx.limits.quantifiedCalls,
      block: test.name,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
      ...(record ? { record: calls } : {}),
    });
    record?.push(...calls.map((c) => ({ ...c, label: `the encoding: ${c.label}` })));
    if (q.answer === 'error') {
      row.failures.push({ kind: 'error', message: `the encoding: ${q.message ?? 'error'}` });
      return done();
    }
    row.source = q.answer;
    if (q.answer === 'unknown') {
      if (q.reason === 'budget') row.overBudget = true;
      return done('unknown', `deciding with the encoding: ${q.message ?? 'no result'}`);
    }
  } else {
    const r = await solve('decide with the encoding', encoding, { models: 1 });
    if (r.status === 'error') {
      row.failures.push({ kind: 'error', message: errorText(r, encoding, 'the encoding') });
      return done();
    }
    row.source = answerOf(r);
    if (row.source === 'unknown') return done('unknown', 'deciding with the encoding timed out');
    if (row.source === 'yes') {
      // which witness predicates are true in some solution: the brave consequences
      const b = await solve('witness atoms true in some solution', encoding, {
        models: 0,
        enumMode: 'brave',
      });
      const last = b.status === 'sat' ? b.models[b.models.length - 1] : undefined;
      for (const a of last ?? r.models[0] ?? []) {
        const t = parseTerm(a);
        if (t.t === 'fun') sanity.seen.add(`${t.name}/${t.args.length}`);
      }
    }
    // a fragment may only drop constraints
    const fragment = assembleFragmentDecision(problem, facts, 'instance', test.name);
    if (fragment && row.source === 'yes') {
      const f = await solve('decide with the fragment encoding', fragment, { models: 1 });
      if (f.status === 'unsat') sanity.fragment.push(index);
    }
  }

  // 2. the reference
  const reference = assembleReference(problem, facts, 'instance', test.name);
  const r = await solve('decide with the reference', reference, { models: 1 });
  if (r.status === 'error') {
    row.failures.push({ kind: 'error', message: errorText(r, reference, 'the reference') });
    return done();
  }
  row.reference = answerOf(r);
  if (row.reference === 'unknown') return done('unknown', 'deciding with the reference timed out');

  // 3. compare
  const disagree =
    (row.source === 'yes' && row.reference === 'no' && opts.expect !== 'no_to_no') ||
    (row.source === 'no' && row.reference === 'yes' && opts.expect !== 'yes_to_yes');
  if (disagree)
    row.failures.push({
      kind: 'reference-mismatch',
      message: `the encoding says ${row.source} and the reference says ${row.reference}`,
    });
  if (opts.parsimonious && row.source === 'yes' && row.reference === 'yes') {
    const a = await count('count the solutions of the encoding', encoding);
    const b = await count('count the solutions of the reference', reference);
    if (a === undefined || b === undefined)
      return done('unknown', 'counting the solutions timed out');
    row.counts = { source: a, target: b };
    if (a !== b)
      row.failures.push({
        kind: 'count-mismatch',
        message: `the encoding has ${plural(a, 'solution')} and the reference has ${b}`,
      });
  } else if (opts.parsimonious) row.counts = { source: 0, target: 0 };
  return done();
}

/** Runs a test on a problem: the encoding against the reference, plus the sanity checks. */
export async function runProblemTest(
  test: Test,
  problem: Problem,
  ctx: ComposeContext,
  run: RunTestOptions = {},
): Promise<TestResult> {
  const started = performance.now();
  const opts = testOptions(test, undefined, ctx.limits);
  const empty = summarise([], 0, false, [], {});
  let family: Family;
  try {
    if (!problem.subs.some((s) => s.name === 'reference'))
      throw new ComposeError(
        `problem \`${problem.name}\` has no \`reference\`, so a test on it has nothing to compare the encoding with`,
      );
    family = await generateInstances(test, problem, opts, ctx);
    if (test.options.some((o) => o.name === 'balance'))
      family = await balanceFamily(family, problem, opts, ctx, test.name);
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return {
      status: e.status,
      message: e.message,
      summary: { ...empty, subject: 'problem' },
      rows: [],
      stubs: [],
      diagnostics: e.diagnostics,
      calls: [],
      timeMs: performance.now() - started,
    };
  }
  const sanity: Sanity = { seen: new Set(), fragment: [] };
  const total = family.instances.length;
  const rows: InstanceRow[] = new Array<InstanceRow>(total);
  let next = 0;
  let finished = 0;
  let failures = 0;
  let crashed: unknown;
  const worker = async () => {
    while (next < total && !ctx.signal?.aborted && crashed === undefined) {
      const k = next++;
      try {
        const row = await runOne(test, problem, ctx, opts, k, family.instances[k]!, sanity);
        rows[k] = row;
        finished++;
        if (row.outcome === 'fail' || row.outcome === 'error') failures++;
        run.onProgress?.({ done: finished, total, failures, row });
      } catch (e) {
        crashed = e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, run.concurrency ?? 4) }, () => worker()));
  if (crashed !== undefined) throw crashed;
  const ran = rows.filter((r) => r !== undefined);
  const summary = {
    ...summarise(ran, total, family.complete, [], {}),
    subject: 'problem' as const,
    ...(family.renamed ? { renamed: family.renamed } : {}),
    ...(family.balance ? { balance: family.balance } : {}),
  };
  // the calls of one instance, for check export
  const calls = [...family.calls];
  const shown = ran.find((r) => r.outcome === 'fail') ?? ran[0];
  if (shown && !ctx.signal?.aborted) {
    const record: SolverCall[] = [];
    await runOne(
      test,
      problem,
      ctx,
      opts,
      shown.index,
      family.instances[shown.index]!,
      {
        seen: new Set(),
        fragment: [],
      },
      record,
    );
    calls.push(...record.map((c) => ({ ...c, label: `instance ${shown.index + 1}: ${c.label}` })));
  }
  // sanity checks
  const warnings: string[] = [];
  if (summary.decided > 0 && summary.source.no === 0)
    warnings.push('the encoding never said no on this family');
  if (summary.decided > 0 && summary.source.yes === 0)
    warnings.push('the encoding never said yes on this family');
  if (!isQuantified(problem) && summary.source.yes > 0) {
    const never = problem.witnessSig
      .map((w) => `${w.name}/${w.args.length}`)
      .filter((w) => !sanity.seen.has(w));
    for (const w of never)
      warnings.push(`witness predicate \`${w}\` is never true in any solution`);
  }
  if (sanity.fragment.length) {
    const list = sanity.fragment
      .sort((a, b) => a - b)
      .slice(0, 5)
      .map((k) => k + 1);
    warnings.push(
      `the fragment encoding has no solution on ${plural(sanity.fragment.length, 'yes-instance')} of the encoding (${list.join(', ')}${sanity.fragment.length > 5 ? ', …' : ''}): a fragment may only drop constraints, never add them`,
    );
  }
  if (warnings.length) summary.warnings = warnings;
  const base = {
    summary,
    rows: ran,
    stubs: [],
    diagnostics: family.diagnostics,
    calls,
    timeMs: performance.now() - started,
  };
  if (ctx.signal?.aborted && ran.length < total)
    return {
      ...base,
      status: 'unknown',
      message: `cancelled after ${plural(ran.length, 'instance')} of ${total}`,
    };
  const notes: string[] = familyNotes(family);
  const overBudget = ran.filter((r) => r.outcome === 'unknown' && r.overBudget).length;
  if (summary.timeouts > overBudget)
    notes.push(`${plural(summary.timeouts - overBudget, 'instance')} timed out`);
  if (overBudget)
    notes.push(
      `${plural(overBudget, 'instance')} undecided: more than ${ctx.limits.quantifiedCalls} solver calls for a quantified decision`,
    );
  const warn = warnings.length ? `; warning: ${warnings.join('; warning: ')}` : '';
  const tail = (notes.length ? `; ${notes.join('; ')}` : '') + warn;
  if (summary.failures || summary.errors) {
    const kinds = Object.entries(summary.kinds)
      .map(
        ([k, n]) =>
          `${n} × ${k === 'reference-mismatch' ? 'encoding and reference disagree' : k === 'count-mismatch' ? 'numbers of solutions differ' : k}`,
      )
      .join(', ');
    return {
      ...base,
      status: summary.failures ? 'refuted' : 'error',
      message: `${plural(summary.failures + summary.errors, 'failing instance')} of ${total}: ${kinds}${tail}`,
    };
  }
  if (total === 0)
    return {
      ...base,
      status: 'error',
      message: 'the test has no instances: its generator has no answer set',
    };
  if (summary.decided === 0)
    return { ...base, status: 'unknown', message: `no instance was decided${tail}` };
  const counted = ran.filter((r) => r.counts && r.source === 'yes').length;
  return {
    ...base,
    status: 'tested',
    message:
      `${summary.source.yes} yes, ${summary.source.no} no${family.complete ? ' (all the instances there are)' : ''}; the encoding and the reference agree` +
      (opts.parsimonious
        ? counted
          ? `; the numbers of solutions agree on ${plural(counted, 'yes-instance')}`
          : '; no yes-instance among them, so the numbers of solutions were not compared'
        : '') +
      tail,
  };
}

/** Runs the encoding and the reference on one instance of a test on a problem (for shrinking, M20). */
export function runProblemInstance(
  test: Test,
  problem: Problem,
  ctx: ComposeContext,
  index: number,
  instance: { facts: string[]; name?: string },
): Promise<InstanceRow> {
  const opts = testOptions(test, undefined, ctx.limits);
  return runOne(test, problem, ctx, opts, index, instance, { seen: new Set(), fragment: [] });
}
