// Shrinking (M20, FUTURE.md priority 7): reduce a failing source instance of
// a test to a small one that still fails in the same way, so that the
// counterexample can be read.
//
// The search is greedy delta debugging over three kinds of steps, each kept
// only when the smaller instance still fails with the same kind of failure:
//
// 1. remove elements, with every fact they occur in (halves first, then
//    quarters, down to single elements);
// 2. remove single facts, except the kind facts of elements that stay
//    (`node(a)` goes with `a`);
// 3. lower integer arguments (`int` positions of the signature) towards 0.
//
// A shrunk instance need not belong to the test's family: a generator of
// 3-SAT formulas never makes a clause with two literals, and a reduction may
// fail on such an "instance" for a reason the family never meets. So by
// default (`within: 'family'`) every step must stay in the family: the
// generator, with its `#const` values lowered where that helps, must have an
// answer set equal to the smaller instance up to a renaming of elements (one
// solver call per tried constant tuple, with the renaming guessed by clingo).
// With `within: 'any'` every instance over the signature is allowed, and the
// result says that it may lie outside the family.
import type { AspEngine } from '@gadgetlab/engine/api';
import type { Limits } from './limits';
import { testSubject, type Problem, type Project, type Test } from './model';
import { composeContext, ComposeError, type ComposeContext } from './parts';
import { runProblemInstance } from './problemtest';
import { compareTerms, parseTerm, showTerm, type Term } from './term';
import {
  assembleGenerator,
  failureLabel,
  runInstance,
  testEnv,
  type FailureKind,
  type InstanceRow,
} from './testrun';

export interface ShrinkProgress {
  /** Candidates tried so far, and the size of the smallest failing instance. */
  tried: number;
  facts: number;
  elements: number;
  step: 'elements' | 'facts' | 'numbers';
}

export interface ShrinkOptions {
  /** `family` (default when the test has a generator): every step stays in the family. */
  within?: 'family' | 'any';
  /** Candidates tried at most (default 300). */
  maxCandidates?: number;
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  onProgress?: (p: ShrinkProgress) => void;
}

export interface ShrinkResult {
  /** `shrunk`: a smaller failing instance; `minimal`: no step kept it failing; `unknown`: cut short. */
  status: 'shrunk' | 'minimal' | 'unknown' | 'error';
  message: string;
  /** The kind of failure kept. */
  kind?: FailureKind;
  original: string[];
  /** The smallest failing instance found (the original when nothing was removed). */
  facts: string[];
  /** Its row, as the test's pipeline reports it. */
  row?: InstanceRow;
  within: 'family' | 'any';
  /** With `within: 'family'`: the constants under which the generator makes it. */
  consts?: Record<string, number>;
  tried: number;
  timeMs: number;
}

/** A stable order of facts. */
const sortFacts = (facts: string[]) => facts.map(parseTerm).sort(compareTerms).map(showTerm);

/** The `elem` arguments of a fact, by the problem's signature. */
function elemsOf(problem: Problem, fact: string): string[] {
  const t = parseTerm(fact);
  if (t.t !== 'fun') return [];
  const decl = problem.instanceSig.find(
    (d) => d.name === t.name && d.args.length === t.args.length,
  );
  return t.args.flatMap((a, k) => (decl?.args[k] === 'elem' ? [showTerm(a)] : []));
}

function elementsOf(problem: Problem, facts: string[]): string[] {
  const seen = new Set<string>();
  for (const f of facts) for (const e of elemsOf(problem, f)) seen.add(e);
  return [...seen];
}

/** True for a unary kind fact such as `node(a)`: it goes with its element. */
function isKindFact(problem: Problem, fact: string): boolean {
  const t = parseTerm(fact);
  if (t.t !== 'fun' || t.args.length !== 1) return false;
  return problem.instanceSig.some(
    (d) => d.name === t.name && d.args.length === 1 && d.args[0] === 'elem',
  );
}

/** The `#const name = <int>.` statements of a test's generator. */
export function generatorConsts(test: Test): { name: string; value: number }[] {
  const sub = test.subs.find((s) => s.name === 'instances');
  if (!sub) return [];
  const out: { name: string; value: number }[] = [];
  for (const m of sub.masked.matchAll(/#const\s+([a-z][A-Za-z0-9_]*)\s*=\s*(-?\d+)\s*\./g))
    out.push({ name: m[1]!, value: Number(m[2]) });
  return out;
}

/**
 * The membership program: the generator, the candidate as `gl_c/1` facts,
 * and a guessed bijection from the candidate's elements onto the generated
 * instance's elements that maps the candidate's facts exactly onto the
 * generated ones.
 */
function membershipText(test: Test, problem: Problem, candidate: string[]): string {
  const gen = assembleGenerator(test, problem).text;
  const lines: string[] = [];
  const elems = elementsOf(problem, candidate);
  lines.push(candidate.map((f) => `gl_c(${f}).`).join(' ') || '#defined gl_c/1.');
  lines.push(elems.map((e) => `gl_ce(${e}).`).join(' ') || '#defined gl_ce/1.');
  lines.push('#defined gl_dom/1. #defined gl_img/1. #defined gl_holds/1.');
  for (const d of problem.instanceSig) {
    const vars = d.args.map((_, k) => `X${k}`);
    const ys = d.args.map((a, k) => (a === 'elem' ? `Y${k}` : `X${k}`));
    const atom = (xs: string[]) => (xs.length ? `${d.name}(${xs.join(',')})` : d.name);
    d.args.forEach((a, k) => {
      if (a === 'elem') lines.push(`gl_dom(X${k}) :- ${atom(vars)}.`);
    });
    const maps = d.args.flatMap((a, k) => (a === 'elem' ? [`gl_map(X${k},Y${k})`] : []));
    lines.push(
      `gl_img(${atom(ys)}) :- gl_c(${atom(vars)})${maps.length ? `, ${maps.join(', ')}` : ''}.`,
    );
    lines.push(`gl_holds(${atom(vars)}) :- ${atom(vars)}.`);
  }
  lines.push(
    '1 { gl_map(E,Y) : gl_dom(Y) } 1 :- gl_ce(E).',
    ':- gl_map(E1,Y), gl_map(E2,Y), E1 < E2.',
    'gl_hit(Y) :- gl_map(_,Y).',
    ':- gl_dom(Y), not gl_hit(Y).',
    ':- gl_holds(F), not gl_img(F).',
    ':- gl_img(F), not gl_holds(F).',
  );
  // keep the generator's projection: it shows only instance atoms
  return `${gen}\n${lines.join('\n')}\n`;
}

/** Constant tuples to try for membership: the original values and every smaller one, smallest last. */
function constTuples(
  consts: { name: string; value: number }[],
  cap = 64,
): Record<string, number>[] {
  let tuples: Record<string, number>[] = [{}];
  for (const c of consts) {
    const next: Record<string, number>[] = [];
    for (const t of tuples)
      for (let v = c.value; v >= Math.min(0, c.value); v--) next.push({ ...t, [c.name]: v });
    tuples = next;
  }
  // the largest first: a slightly smaller instance needs slightly smaller constants
  tuples.sort(
    (a, b) =>
      Object.values(b).reduce((x, y) => x + y, 0) - Object.values(a).reduce((x, y) => x + y, 0),
  );
  return tuples.slice(0, cap);
}

/** Shrinks a failing instance of a test (on a reduction or on a problem). */
export async function shrinkInstance(
  project: Project,
  test: Test,
  facts: string[],
  engine: AspEngine,
  opts: ShrinkOptions = {},
): Promise<ShrinkResult> {
  const started = performance.now();
  const ctx: ComposeContext = composeContext(project, engine, {
    ...(opts.limits ? { limits: opts.limits } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const original = sortFacts(facts);
  const hasGenerator = !test.instancesFrom && test.subs.some((s) => s.name === 'instances');
  const within = opts.within ?? (hasGenerator ? 'family' : 'any');
  const base = { original, facts: original, within, tried: 0 } as const;
  const done = (r: Omit<ShrinkResult, 'timeMs'>): ShrinkResult => ({
    ...r,
    timeMs: performance.now() - started,
  });
  const subject = testSubject(project, test);
  if (!subject)
    return done({ ...base, status: 'error', message: `unknown subject of \`${test.name}\`` });
  let problem: Problem;
  let run: (f: string[]) => Promise<InstanceRow>;
  try {
    if (subject.kind === 'problem') {
      problem = subject.problem;
      run = (f) => runProblemInstance(test, subject.problem, ctx, 0, { facts: f });
    } else {
      const env = testEnv(test, ctx);
      problem = env.source;
      run = (f) => runInstance(env, 0, { facts: f });
    }
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return done({ ...base, status: 'error', message: e.message });
  }
  if (within === 'family' && !hasGenerator)
    return done({
      ...base,
      status: 'error',
      message:
        'the test takes its instances from instance blocks, so it has no family to stay in: shrink with any instance allowed',
    });

  // the failure to keep
  const first = await run(original);
  const kind = first.failures.find((f) => f.kind !== 'error')?.kind;
  if (first.outcome !== 'fail' || !kind)
    return done({
      ...base,
      status: 'error',
      message:
        first.outcome === 'pass'
          ? 'the instance does not fail: run the test again, the project may have changed'
          : `the instance does not fail with a counterexample (${first.outcome}${first.note ? `: ${first.note}` : ''})`,
    });
  if (kind === 'dependency')
    return done({
      ...base,
      status: 'error',
      kind,
      message:
        'a dependency failure involves two instances of the family; it cannot be shrunk alone',
    });

  const consts = generatorConsts(test);
  const tuples = constTuples(consts);
  const maxCandidates = opts.maxCandidates ?? 300;
  let tried = 0;
  let current = original;
  let row = first;
  let constsUsed: Record<string, number> | undefined;
  let cut: string | undefined;
  const memo = new Map<string, boolean>();

  const inFamily = async (f: string[]): Promise<Record<string, number> | undefined> => {
    const text = membershipText(test, problem, f);
    for (const c of tuples) {
      if (ctx.signal?.aborted) return undefined;
      const r = await engine.solve(
        { program: text, models: 1, consts: c, timeoutMs: ctx.limits.testCallTimeoutMs },
        ctx.signal,
      );
      if (r.status === 'sat') return c;
    }
    return undefined;
  };
  /** True if a candidate fails the same way (and stays in the family); keeps it as current. */
  const tryCandidate = async (f: string[], step: ShrinkProgress['step']): Promise<boolean> => {
    if (f.length === 0) return false;
    const key = f.join(' ');
    if (memo.has(key)) return memo.get(key)!;
    if (tried >= maxCandidates) {
      cut = `stopped after ${tried} candidates`;
      return false;
    }
    if (ctx.signal?.aborted) {
      cut = 'cancelled';
      return false;
    }
    tried++;
    let c: Record<string, number> | undefined;
    if (within === 'family') {
      c = await inFamily(f);
      if (!c) {
        memo.set(key, false);
        return false;
      }
    }
    const r = await run(f);
    const ok = r.outcome === 'fail' && r.failures.some((x) => x.kind === kind);
    memo.set(key, ok);
    if (ok) {
      current = f;
      row = r;
      if (c) constsUsed = c;
    }
    opts.onProgress?.({
      tried,
      facts: current.length,
      elements: elementsOf(problem, current).length,
      step,
    });
    return ok;
  };
  const stopped = () => cut !== undefined;

  // 1. elements, in chunks that halve
  let elems = elementsOf(problem, current);
  let chunk = Math.max(1, Math.ceil(elems.length / 2));
  while (chunk >= 1 && !stopped()) {
    let progress = false;
    for (let at = 0; at < elems.length && !stopped();) {
      const drop = new Set(elems.slice(at, at + chunk));
      const f = current.filter((x) => !elemsOf(problem, x).some((e) => drop.has(e)));
      if (f.length < current.length && (await tryCandidate(f, 'elements'))) {
        elems = elementsOf(problem, current);
        progress = true;
      } else at += chunk;
    }
    if (!progress) chunk = chunk === 1 ? 0 : Math.ceil(chunk / 2);
  }

  // 2. single facts, but not the kind fact of an element that stays
  let changed = true;
  while (changed && !stopped()) {
    changed = false;
    for (const fact of [...current]) {
      if (stopped()) break;
      if (!current.includes(fact)) continue;
      if (isKindFact(problem, fact)) {
        const e = elemsOf(problem, fact)[0]!;
        const used = current.some((x) => x !== fact && elemsOf(problem, x).includes(e));
        if (used) continue;
      }
      if (
        await tryCandidate(
          current.filter((x) => x !== fact),
          'facts',
        )
      )
        changed = true;
    }
  }

  // 3. integers towards 0
  changed = true;
  while (changed && !stopped()) {
    changed = false;
    for (const fact of [...current]) {
      if (stopped()) break;
      const t = parseTerm(fact);
      if (t.t !== 'fun') continue;
      const decl = problem.instanceSig.find(
        (d) => d.name === t.name && d.args.length === t.args.length,
      );
      for (let k = 0; k < t.args.length; k++) {
        const a = t.args[k]!;
        if (decl?.args[k] !== 'int' || a.t !== 'num' || a.v <= 0) continue;
        for (const v of [...new Set([0, Math.floor(a.v / 2), a.v - 1])].filter((x) => x < a.v)) {
          const args: Term[] = t.args.map((x, j) => (j === k ? { t: 'num', v } : x));
          const smaller = showTerm({ ...t, args });
          if (current.includes(smaller)) continue;
          const f = sortFacts(current.map((x) => (x === fact ? smaller : x)));
          if (await tryCandidate(f, 'numbers')) {
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
      if (changed) break;
    }
  }

  const label = failureLabel(kind);
  const size = (f: string[]) =>
    `${f.length} fact${f.length === 1 ? '' : 's'}, ${elementsOf(problem, f).length} element${elementsOf(problem, f).length === 1 ? '' : 's'}`;
  const where =
    within === 'family'
      ? ` It is in the test's family${
          constsUsed && Object.keys(constsUsed).length
            ? ` with ${Object.entries(constsUsed)
                .map(([k, v]) => `${k} = ${v}`)
                .join(', ')}`
            : ''
        }, up to the names of its elements.`
      : ' It may lie outside the test’s family: check that it is an instance you mean.';
  const status: ShrinkResult['status'] =
    current !== original ? 'shrunk' : cut === 'cancelled' ? 'unknown' : 'minimal';
  const message =
    current === original
      ? `no smaller instance fails with “${label}”${within === 'family' ? ' within the family' : ''} (${tried} tried)${cut ? `; ${cut}` : ''}`
      : `from ${size(original)} to ${size(current)}, still “${label}” (${tried} tried${cut ? `; ${cut}` : ''}).${where}`;
  return done({
    status,
    message,
    kind,
    original,
    facts: current,
    row,
    within,
    ...(constsUsed ? { consts: constsUsed } : {}),
    tried,
  });
}
