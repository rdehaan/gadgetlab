// Bounded end-to-end tests of a reduction (spec §6). A test runs a reduction
// on a bounded family of source instances and checks, per instance:
//
// 1. decide the source instance with the source problem's encoding;
// 2. expand the reduction;
// 3. decide the target instance: concretely (the flattened target with the
//    target problem's full encoding), abstractly (the contract-level program
//    over the placed gadgets, plus `accept`), or both;
// 4. compare, record sizes and timings, and check the witness maps when both
//    sides are yes-instances.
//
// An instance of a problem with quantified blocks is decided by the quantified
// solver (spec §7), within its call budget; such a target is decided
// concretely only.
//
// A passing test is evidence, not proof: its status is Tested (n instances).
import type { SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import { mapDiagnostics, ProgramBuilder, sortFacts, type AssembledProgram } from './assemble';
import type { Flattened } from './flatten';
import { groundFacts } from './ground';
import { assumingMessage, trustedStubs } from './implement';
import type { Limits } from './limits';
import {
  getBlock,
  isQuantified,
  type Problem,
  type ProjectDiagnostic,
  type Reduction,
  type SubBlock,
  type Test,
} from './model';
import { ComposeError, type ComposeContext, type GroundParts } from './parts';
import {
  abstractTarget,
  expand,
  groundRules,
  reductionProblems,
  type AbstractTarget,
} from './reduction';
import { decideQuantified, factsPart } from './quantified';
import type { SolverCall } from './relation';
import { compareTerms, parseTerm, showTerm } from './term';
import { assembleDecision } from './witness';
import {
  checkBackwardAbstract,
  checkBackwardConcrete,
  checkForwardAbstract,
  checkForwardConcrete,
  MAP_NAMES,
  type MapEnv,
  type MapName,
  type MapOutcome,
} from './witnessmap';

export interface ResolvedTestOptions {
  /** Take the first `limit` answer sets of the generator, in solver order. */
  limit: number;
  /** Replaces `limit`: take `n` answer sets with randomised heuristics. */
  sample?: { n: number; seed: number };
  /** Per instance step and per solver call (ms). */
  timeoutMs: number;
  expect: 'equivalent' | 'yes_to_yes' | 'no_to_no';
  mode: 'concrete' | 'abstract' | 'both';
  /** Witnesses tried per yes-instance and per witness-map block. */
  witnesses: number;
  /** The seed of witness draws: the sample's seed, or 0. */
  seed: number;
}

/** The defaults of spec §6, "Test blocks". */
export const TEST_DEFAULTS = {
  limit: 1000,
  timeout: 10,
  expect: 'equivalent',
  mode: 'both',
  witnesses: 20,
} as const;

/** A test's options, with the defaults of spec §6 filled in. */
export function testOptions(
  test: Test,
  target: Problem | undefined,
  limits: Limits,
): ResolvedTestOptions {
  const arg = (name: string) => test.options.find((o) => o.name === name)?.args;
  const sample = arg('sample');
  const timeout = arg('timeout');
  return {
    limit: Number(arg('limit')?.[0] ?? TEST_DEFAULTS.limit),
    ...(sample ? { sample: { n: Number(sample[0]), seed: Number(sample[1]) } } : {}),
    timeoutMs: timeout ? Number(timeout[0]) * 1000 : limits.testCallTimeoutMs,
    expect: (arg('expect')?.[0] ?? TEST_DEFAULTS.expect) as ResolvedTestOptions['expect'],
    mode: (arg('mode')?.[0] ??
      (target && isQuantified(target)
        ? 'concrete'
        : TEST_DEFAULTS.mode)) as ResolvedTestOptions['mode'],
    witnesses: Number(arg('witnesses')?.[0] ?? TEST_DEFAULTS.witnesses),
    seed: sample ? Number(sample[1]) : 0,
  };
}

export type Answer = 'yes' | 'no' | 'unknown';

export type FailureKind =
  | 'yes-to-no' // the source is a yes-instance, its image is not
  | 'no-to-yes' // the source is a no-instance, its image is a yes-instance
  | 'abstract-concrete' // the abstract and the concrete answer differ
  | 'forward-not-extendable'
  | 'backward-not-solution'
  | 'error';

export interface TestFailure {
  kind: FailureKind;
  /** The level the failure was found at. */
  level?: 'concrete' | 'abstract';
  message: string;
  /** For witness maps: the witness the map was applied to, and what it derived. */
  input?: string[];
  derived?: string[];
}

/** How a failure kind is written for people. */
export function failureLabel(kind: FailureKind): string {
  switch (kind) {
    case 'yes-to-no':
      return 'yes-instance mapped to a no-instance';
    case 'no-to-yes':
      return 'no-instance mapped to a yes-instance';
    case 'abstract-concrete':
      return 'abstract and concrete answers differ';
    case 'forward-not-extendable':
      return 'forward map not extendable';
    case 'backward-not-solution':
      return 'backward map not a solution';
    case 'error':
      return 'error';
  }
}

export interface InstanceRow {
  /** Position in the test's family, from 0. */
  index: number;
  /** The source instance: ground facts, sorted. */
  facts: string[];
  /** The name of the `instance` block, with `instances from`. */
  name?: string;
  source: Answer;
  /** The target's answer by level; absent when the level was not run. */
  concrete?: Answer;
  abstract?: Answer;
  sourceSize: { elements: number; facts: number };
  /** Size of the expanded target; absent when it could not be expanded. */
  targetSize?: { elements: number; facts: number };
  /** `pass`, `fail`, `unknown` (a timeout) or `error`. */
  outcome: 'pass' | 'fail' | 'unknown' | 'error';
  failures: TestFailure[];
  /** Witness-map checks made on this instance. */
  mapChecks: number;
  /** Why the outcome is `unknown`, and notes such as the alias limit. */
  note?: string;
  /** The outcome is `unknown` because a quantified decision ran out of solver calls. */
  overBudget?: boolean;
  timeMs: number;
}

export interface TestSummary {
  /** Instances in the family, and those decided on both sides. */
  instances: number;
  decided: number;
  source: { yes: number; no: number };
  target: { yes: number; no: number };
  failures: number;
  timeouts: number;
  errors: number;
  /** Failures by kind. */
  kinds: Partial<Record<FailureKind, number>>;
  /** Witness-map checks by block: how many ran and how many failed. */
  maps: Partial<Record<MapName, { checked: number; failed: number }>>;
  /** The levels the target was decided at. */
  levels: ('concrete' | 'abstract')[];
  /** True if the generator was exhausted: these are all its instances. */
  complete: boolean;
}

export interface TestResult {
  status: 'tested' | 'refuted' | 'unknown' | 'error';
  message: string;
  summary: TestSummary;
  rows: InstanceRow[];
  /** Unimplemented or unverified stubs whose contracts the abstract level trusted. */
  stubs: string[];
  diagnostics: ProjectDiagnostic[];
  /** The generator call, and the calls of one instance (the first failure, else the first). */
  calls: SolverCall[];
  timeMs: number;
}

export interface TestProgress {
  done: number;
  total: number;
  failures: number;
  /** The row just finished. */
  row?: InstanceRow;
}

export interface RunTestOptions {
  /** Instances in flight at once; the engine pool queues their solver calls. */
  concurrency?: number;
  onProgress?: (p: TestProgress) => void;
}

const sortAtoms = (atoms: string[]) => atoms.map(parseTerm).sort(compareTerms).map(showTerm);

/** The program of a test's `instances` generator: source sort facts, the block, the projection. */
export function assembleGenerator(test: Test, source: Problem): AssembledProgram {
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${source.name}`, sortFacts(source) || '%', source.name);
  const sub = test.subs.find((s) => s.name === 'instances');
  if (sub) b.sub(test, sub);
  b.generated(
    'projection onto the source signature',
    source.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ') +
      '\n#show.\n' +
      source.instanceSig.map((d) => `#show ${d.name}/${d.args.length}.`).join(' '),
  );
  return b.build();
}

export interface Family {
  instances: { facts: string[]; name?: string }[];
  complete: boolean;
  calls: SolverCall[];
  diagnostics: ProjectDiagnostic[];
}

/** The source instances of a test: from its generator, or from named `instance` blocks. */
export async function generateInstances(
  test: Test,
  source: Problem,
  opts: ResolvedTestOptions,
  ctx: ComposeContext,
): Promise<Family> {
  if (test.instancesFrom) {
    const instances: Family['instances'] = [];
    for (const ref of test.instancesFrom) {
      const block = getBlock(ctx.project, ref.name, 'instance');
      if (!block) throw new ComposeError(`unknown instance \`${ref.name}\``);
      if (block.problem.name !== source.name)
        throw new ComposeError(
          `instance \`${ref.name}\` belongs to problem \`${block.problem.name}\`, but the reduction reads \`${source.name}\``,
        );
      const r = await groundFacts(ctx.project, block, ctx.engine, {
        timeoutMs: ctx.limits.explicitTimeoutMs,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      if (r.status !== 'ok')
        throw new ComposeError(
          `\`facts\` of \`${ref.name}\`: ${r.message ?? r.status}`,
          r.status === 'unknown' ? 'unknown' : 'error',
          r.diagnostics,
        );
      instances.push({ facts: sortAtoms(r.facts.map((f) => f.key)), name: ref.name });
    }
    return { instances, complete: true, calls: [], diagnostics: [] };
  }
  const program = assembleGenerator(test, source);
  const n = opts.sample ? opts.sample.n : opts.limit;
  const request: SolveRequest = {
    program: program.text,
    models: n,
    project: true,
    ...(opts.sample ? { randomise: { seed: opts.sample.seed } } : {}),
    timeoutMs: ctx.limits.explicitTimeoutMs,
  };
  const r = await ctx.engine.solve(request, ctx.signal);
  const diagnostics = mapDiagnostics(program, r.diagnostics, test.name).filter(
    (d) => d.severity !== 'info',
  );
  if (r.status === 'error')
    throw new ComposeError(
      `clingo reported an error in \`instances\` of \`${test.name}\``,
      'error',
      diagnostics,
    );
  if (r.status === 'unknown')
    throw new ComposeError(
      ctx.signal?.aborted ? 'cancelled' : `the generator of \`${test.name}\` timed out`,
      'unknown',
      diagnostics,
    );
  const seen = new Set<string>();
  const instances: Family['instances'] = [];
  for (const m of r.models) {
    const facts = sortAtoms(m);
    const key = facts.join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    instances.push({ facts });
  }
  const call: SolverCall = {
    label: 'instance generator',
    program,
    request,
    outcome: { kind: 'query', satisfiable: r.status === 'sat' },
    exact: true,
  };
  return {
    instances,
    // with n = 0 clingo enumerates everything
    complete: r.exhausted && (n === 0 || r.models.length < n),
    calls: [call],
    diagnostics,
  };
}

/** The elements of a fact set, by a problem's instance signature. */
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

/** What the instances of one test run share. */
export interface TestEnv {
  test: Test;
  red: Reduction;
  source: Problem;
  target: Problem;
  opts: ResolvedTestOptions;
  ctx: ComposeContext;
  maps: Partial<Record<MapName, SubBlock>>;
  /** Set once the concrete level turns out to need unimplemented stubs. */
  concreteUnavailable?: { message: string; stubs: string[] };
  /** Stubs whose contracts the abstract level used. */
  stubs: Set<string>;
  /** Counts a witness-map check. */
  mapCount?: ((name: MapName, failed: boolean) => void) | undefined;
}

/** Builds the environment of a test run, or throws a ComposeError. */
export function testEnv(test: Test, ctx: ComposeContext): TestEnv {
  const red = getBlock(ctx.project, test.reduction.name, 'reduction');
  if (!red) throw new ComposeError(`unknown reduction \`${test.reduction.name}\``);
  const { source, target } = reductionProblems(ctx.project, red);
  const maps: TestEnv['maps'] = {};
  // witness maps need both problems unquantified (lint L11)
  if (!isQuantified(source) && !isQuantified(target))
    for (const name of MAP_NAMES) {
      const sub = red.subs.find((s) => s.name === name);
      if (sub) maps[name] = sub;
    }
  return {
    test,
    red,
    source,
    target,
    opts: testOptions(test, target, ctx.limits),
    ctx,
    maps,
    stubs: new Set(),
  };
}

const answerOf = (r: SolveResult): Answer =>
  r.status === 'sat' ? 'yes' : r.status === 'unsat' ? 'no' : 'unknown';

/**
 * Runs the pipeline of spec §6 on one source instance. With `record`, every
 * solver call is kept for check export.
 */
export async function runInstance(
  env: TestEnv,
  index: number,
  instance: { facts: string[]; name?: string },
  record?: SolverCall[],
): Promise<InstanceRow> {
  const started = performance.now();
  const { opts, ctx, red, source, target } = env;
  const { facts } = instance;
  const seed = opts.seed + index;
  const row: InstanceRow = {
    index,
    facts,
    ...(instance.name ? { name: instance.name } : {}),
    source: 'unknown',
    sourceSize: { elements: elements(source, facts), facts: facts.length },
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
  const solve: MapEnv['solve'] = async (label, program, request) => {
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
  const errorText = (r: SolveResult, program: AssembledProgram, what: string) => {
    const d = mapDiagnostics(program, r.diagnostics, red.name).find((x) => x.severity === 'error');
    return `clingo reported an error in ${what}${d ? `: ${d.message}` : ''}`;
  };
  const draw = (wanted: boolean): Omit<SolveRequest, 'program'> =>
    wanted && opts.witnesses > 0
      ? { models: opts.witnesses, project: true, randomise: { seed } }
      : { models: 1 };
  /** Decides an instance of a quantified problem; false if the row is finished by it. */
  const quantified = async (
    problem: Problem,
    its: string[],
    what: string,
    label: string,
    block: string,
    set: (a: Answer) => void,
  ): Promise<boolean> => {
    const calls: SolverCall[] = [];
    const q = await decideQuantified(problem, factsPart(its, label, block), ctx.engine, {
      timeoutMs: opts.timeoutMs,
      budget: ctx.limits.quantifiedCalls,
      block: red.name,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
      ...(record ? { record: calls } : {}),
    });
    record?.push(...calls.map((c) => ({ ...c, label: `${what}: ${c.label}` })));
    if (q.answer === 'error') {
      row.failures.push({ kind: 'error', message: `${what}: ${q.message ?? 'error'}` });
      done();
      return false;
    }
    set(q.answer);
    if (q.answer === 'unknown') {
      if (q.reason === 'budget') row.overBudget = true;
      done('unknown', `deciding ${what}: ${q.message ?? 'no result'}`);
      return false;
    }
    return true;
  };
  const levels: ('concrete' | 'abstract')[] =
    opts.mode === 'both' ? ['concrete', 'abstract'] : [opts.mode];
  const wantConcrete = levels.includes('concrete') && !env.concreteUnavailable;
  const wantAbstract = levels.includes('abstract');

  // 1. decide the source instance
  const sourceProgram = assembleDecision(source, facts, 'source instance', env.test.name);
  const forward =
    (wantConcrete && env.maps['forward concrete']) ||
    (wantAbstract && env.maps['forward abstract']);
  let sourceWitnesses: string[][] = [];
  if (isQuantified(source)) {
    const set = (a: Answer) => void (row.source = a);
    if (
      !(await quantified(
        source,
        facts,
        'the source instance',
        'source instance',
        env.test.name,
        set,
      ))
    )
      return row;
  } else {
    const s = await solve('decide the source instance', sourceProgram, draw(Boolean(forward)));
    if (s.status === 'error') {
      row.failures.push({
        kind: 'error',
        message: errorText(s, sourceProgram, 'the source instance'),
      });
      return done();
    }
    row.source = answerOf(s);
    if (row.source === 'unknown') return done('unknown', 'deciding the source instance timed out');
    sourceWitnesses = s.models.map(sortAtoms);
  }

  // 2. expand the reduction
  let parts: GroundParts;
  let flat: Flattened | undefined;
  try {
    parts = await groundRules(red, facts, ctx, { timeoutMs: opts.timeoutMs });
    record?.push({
      label: 'ground the rules on the source instance',
      program: parts.program,
      request: { program: parts.program.text, models: 2 },
      outcome: { kind: 'query', satisfiable: true },
      exact: true,
    });
    if (!env.concreteUnavailable) {
      try {
        flat = (await expand(red, facts, ctx, { parts })).flat;
      } catch (e) {
        if (!(e instanceof ComposeError) || !e.stubs) throw e;
        env.concreteUnavailable = { message: e.message, stubs: e.stubs };
      }
    }
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    if (e.status === 'unknown') return done('unknown', e.message);
    row.failures.push({ kind: 'error', message: e.message });
    return done();
  }
  if (flat)
    row.targetSize = {
      elements: new Set(flat.aliases.values()).size,
      facts: flat.facts.length,
    };

  // 3. decide the target instance
  let targetProgram: AssembledProgram | undefined;
  let targetWitnesses: string[][] = [];
  if (levels.includes('concrete') && flat && isQuantified(target)) {
    const set = (a: Answer) => void (row.concrete = a);
    const label = `target instance: the expansion of ${red.name}`;
    if (
      !(await quantified(
        target,
        flat.facts.map(showTerm),
        'the target instance',
        label,
        red.name,
        set,
      ))
    )
      return row;
  } else if (levels.includes('concrete') && flat) {
    targetProgram = assembleDecision(
      target,
      flat.facts.map(showTerm),
      `target instance: the expansion of ${red.name}`,
      red.name,
    );
    const t = await solve(
      'decide the target instance (concrete)',
      targetProgram,
      draw(row.source === 'yes' && Boolean(env.maps['backward concrete'])),
    );
    if (t.status === 'error') {
      row.failures.push({
        kind: 'error',
        level: 'concrete',
        message: errorText(t, targetProgram, 'the target instance'),
      });
      return done();
    }
    row.concrete = answerOf(t);
    targetWitnesses = t.models.map(sortAtoms);
  }
  let abs: AbstractTarget | undefined;
  let abstractWitnesses: string[][] = [];
  if (wantAbstract) {
    try {
      abs = await abstractTarget(red, facts, parts, ctx);
    } catch (e) {
      if (!(e instanceof ComposeError)) throw e;
      if (e.status === 'unknown') return done('unknown', e.message);
      row.failures.push({ kind: 'error', level: 'abstract', message: e.message });
      return done();
    }
    for (const stub of abs.stubs) env.stubs.add(stub);
    const t = await solve(
      'decide the target instance (abstract)',
      abs.program,
      draw(row.source === 'yes' && Boolean(env.maps['backward abstract'])),
    );
    if (t.status === 'error') {
      row.failures.push({
        kind: 'error',
        level: 'abstract',
        message: errorText(t, abs.program, 'the contract-level program'),
      });
      return done();
    }
    row.abstract = answerOf(t);
    abstractWitnesses = t.models.map(sortAtoms);
  }

  // 4. compare
  if (row.concrete === 'unknown' || row.abstract === 'unknown')
    return done('unknown', 'deciding the target instance timed out');
  if (row.concrete && row.abstract && row.concrete !== row.abstract)
    row.failures.push({
      kind: 'abstract-concrete',
      message: `the abstract answer is ${row.abstract} and the concrete answer is ${row.concrete}: the contract-level argument is wrong for this instance`,
    });
  for (const level of ['concrete', 'abstract'] as const) {
    const answer = row[level];
    // in mode `both` the concrete answer is the ground truth; a differing abstract answer is reported above
    if (!answer || (level === 'abstract' && row.concrete)) continue;
    if (row.source === 'yes' && answer === 'no' && opts.expect !== 'no_to_no')
      row.failures.push({
        kind: 'yes-to-no',
        level,
        message: 'the source is a yes-instance, but its image is a no-instance',
      });
    if (row.source === 'no' && answer === 'yes' && opts.expect !== 'yes_to_yes')
      row.failures.push({
        kind: 'no-to-yes',
        level,
        message: 'the source is a no-instance, but its image is a yes-instance',
      });
  }

  // witness maps, when both sides are yes-instances
  const mapEnv: MapEnv = {
    red,
    source,
    target,
    aliasFacts: ctx.limits.aliasFacts,
    memo: new Map(),
    solve,
  };
  let timedOut: string | undefined;
  const apply = async (
    name: MapName,
    witnesses: string[][],
    check: (w: string[]) => Promise<MapOutcome>,
  ) => {
    for (const w of witnesses) {
      if (ctx.signal?.aborted) return;
      const out = await check(w);
      row.mapChecks++;
      env.mapCount?.(name, Boolean(out.failure && out.failure.kind !== 'unknown'));
      if (out.note && !row.note?.includes(out.note))
        row.note = row.note ? `${row.note}; ${out.note}` : out.note;
      if (!out.failure) continue;
      if (out.failure.kind === 'unknown') {
        timedOut = out.failure.message;
        return;
      }
      row.failures.push({
        kind: out.failure.kind,
        level: name.split(' ')[1] as 'concrete' | 'abstract',
        message: out.failure.message,
        input: out.failure.input,
        ...(out.failure.derived ? { derived: out.failure.derived } : {}),
      });
      return; // one failing witness per block is enough
    }
  };
  if (row.source === 'yes' && row.concrete === 'yes' && flat && targetProgram) {
    const fc = env.maps['forward concrete'];
    const bc = env.maps['backward concrete'];
    if (fc)
      await apply('forward concrete', sourceWitnesses, (w) =>
        checkForwardConcrete(mapEnv, fc, facts, w, parts, flat, targetProgram),
      );
    if (bc)
      await apply('backward concrete', targetWitnesses, (w) =>
        checkBackwardConcrete(mapEnv, bc, facts, w, parts, flat, sourceProgram),
      );
  }
  if (row.source === 'yes' && row.abstract === 'yes' && abs) {
    const fa = env.maps['forward abstract'];
    const ba = env.maps['backward abstract'];
    const target = abs;
    if (fa)
      await apply('forward abstract', sourceWitnesses, (w) =>
        checkForwardAbstract(mapEnv, fa, facts, w, parts, target.instances, target.program),
      );
    if (ba)
      await apply('backward abstract', abstractWitnesses, (w) =>
        checkBackwardAbstract(mapEnv, ba, facts, w, parts, sourceProgram),
      );
  }
  if (timedOut && row.failures.length === 0) return done('unknown', timedOut);
  return done();
}

/** Summarises the rows of a test. */
export function summarise(
  rows: InstanceRow[],
  total: number,
  complete: boolean,
  levels: ('concrete' | 'abstract')[],
  maps: TestSummary['maps'],
): TestSummary {
  const s: TestSummary = {
    instances: total,
    decided: 0,
    source: { yes: 0, no: 0 },
    target: { yes: 0, no: 0 },
    failures: 0,
    timeouts: 0,
    errors: 0,
    kinds: {},
    maps,
    levels,
    complete,
  };
  for (const r of rows) {
    if (r.source !== 'unknown') s.source[r.source]++;
    const t = r.concrete ?? r.abstract;
    if (t && t !== 'unknown') s.target[t]++;
    if (r.source !== 'unknown' && t && t !== 'unknown') s.decided++;
    if (r.outcome === 'unknown') s.timeouts++;
    if (r.outcome === 'error') s.errors++;
    if (r.outcome === 'fail') s.failures++;
    for (const f of r.failures) s.kinds[f.kind] = (s.kinds[f.kind] ?? 0) + 1;
  }
  return s;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Runs a test: generates its instances and runs the pipeline on each. */
export async function runTest(
  test: Test,
  ctx: ComposeContext,
  run: RunTestOptions = {},
): Promise<TestResult> {
  const started = performance.now();
  const empty = summarise([], 0, false, [], {});
  const fail = (e: ComposeError): TestResult => ({
    status: e.status,
    message: e.message,
    summary: empty,
    rows: [],
    stubs: [],
    diagnostics: e.diagnostics,
    calls: [],
    timeMs: performance.now() - started,
  });
  let env: TestEnv;
  let family: Family;
  try {
    env = testEnv(test, ctx);
    family = await generateInstances(test, env.source, env.opts, ctx);
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return fail(e);
  }
  const maps: TestSummary['maps'] = {};
  env.mapCount = (name, failed) => {
    const m = (maps[name] ??= { checked: 0, failed: 0 });
    m.checked++;
    if (failed) m.failed++;
  };
  const total = family.instances.length;
  const rows: InstanceRow[] = new Array<InstanceRow>(total);
  let next = 0;
  let finished = 0;
  let failures = 0;
  let crashed: unknown;
  const worker = async (budget: number) => {
    while (budget-- > 0 && next < total && !ctx.signal?.aborted && crashed === undefined) {
      const k = next++;
      try {
        const row = await runInstance(env, k, family.instances[k]!);
        rows[k] = row;
        finished++;
        if (row.outcome === 'fail' || row.outcome === 'error') failures++;
        run.onProgress?.({ done: finished, total, failures, row });
      } catch (e) {
        crashed = e;
      }
    }
  };
  // the first instance runs alone: it computes the relations and flattenings the others share
  await worker(1);
  await Promise.all(
    Array.from({ length: Math.max(1, run.concurrency ?? 4) }, () => worker(Infinity)),
  );
  if (crashed !== undefined) {
    if (crashed instanceof ComposeError) return fail(crashed);
    throw crashed;
  }
  const ran = rows.filter((r) => r !== undefined);
  const levels: ('concrete' | 'abstract')[] =
    env.opts.mode === 'both'
      ? env.concreteUnavailable
        ? ['abstract']
        : ['concrete', 'abstract']
      : [env.opts.mode];
  const summary = summarise(ran, total, family.complete, levels, maps);
  const trusted = await trustedStubs([...env.stubs].sort(), ctx).catch(() => [...env.stubs].sort());
  // the calls of one instance, for check export: the first failure, else the first instance
  const calls = [...family.calls];
  const shown = ran.find((r) => r.outcome === 'fail') ?? ran[0];
  if (shown && !ctx.signal?.aborted) {
    const record: SolverCall[] = [];
    await runInstance(
      { ...env, mapCount: undefined },
      shown.index,
      family.instances[shown.index]!,
      record,
    );
    calls.push(...record.map((c) => ({ ...c, label: `instance ${shown.index + 1}: ${c.label}` })));
  }
  const base = {
    summary,
    rows: ran,
    stubs: trusted,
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
  const notes: string[] = [];
  if (env.opts.mode === 'concrete' && env.concreteUnavailable)
    return { ...base, status: 'error', message: env.concreteUnavailable.message };
  if (env.opts.mode === 'both' && env.concreteUnavailable)
    notes.push(`abstract level only: ${env.concreteUnavailable.message}`);
  const overBudget = ran.filter((r) => r.outcome === 'unknown' && r.overBudget).length;
  if (summary.timeouts > overBudget)
    notes.push(`${plural(summary.timeouts - overBudget, 'instance')} timed out`);
  if (overBudget)
    notes.push(
      `${plural(overBudget, 'instance')} undecided: more than ${ctx.limits.quantifiedCalls} solver calls for a quantified decision`,
    );
  if (trusted.length) notes.push(assumingMessage(trusted, ctx));
  const rowNote = ran.find((r) => r.note && r.outcome !== 'unknown')?.note;
  if (rowNote) notes.push(rowNote);
  const tail = notes.length ? `; ${notes.join('; ')}` : '';
  if (summary.failures || summary.errors) {
    const kinds = Object.entries(summary.kinds)
      .map(([k, n]) => `${n} × ${failureLabel(k as FailureKind)}`)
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
  // a direction that no instance exercised was not tested: say so
  const missing =
    summary.source.no === 0 && env.opts.expect !== 'yes_to_yes'
      ? 'no no-instance among them, so the no direction was not exercised'
      : summary.source.yes === 0 && env.opts.expect !== 'no_to_no'
        ? 'no yes-instance among them, so the yes direction was not exercised'
        : undefined;
  const checks = Object.values(maps).reduce((n, m) => n + m.checked, 0);
  return {
    ...base,
    status: 'tested',
    message:
      `${summary.source.yes} yes, ${summary.source.no} no${family.complete ? ' (all the instances there are)' : ''}; no counterexample` +
      (checks ? `; ${plural(checks, 'witness-map check')} passed` : '') +
      (missing ? `; ${missing}` : '') +
      tail,
  };
}
