// Parameterised complexity (M16): a problem's parameter, the claims of a
// reduction about the image's parameter and size, and the growth fit behind
// the FPT warning.
//
// - `parameter k.` in a problem: the parameter is K of the instance fact k(K).
//   `parameter { param(N) :- … }`: it is N of the one `param/1` atom derived
//   from the instance facts (one solver call).
// - `parameter <= <bound>.` in a reduction: on every instance of a test, the
//   image's parameter is at most the bound. `size [facts|elements] <= <bound>.`:
//   the image's size is at most the bound (facts by default). A bound is an
//   integer expression over `k` (the source's parameter) and `n` (the source's
//   size, measured as the claim measures the image), with + - * / ^ and
//   parentheses.
// - FPT growth: for each value of k, the exponent e of size(image) ~ n^e is
//   fitted by least squares on logarithms; a test warns when e grows with k.
//   Evidence, never a verdict.
import type { AspEngine } from '@gadgetlab/engine/api';
import { mapDiagnostics, ProgramBuilder, sortFacts } from './assemble';
import type { Problem, ProjectDiagnostic } from './model';
import { parseTerm, showTerm } from './term';

/** A bound: an integer expression over k and n. */
export type Bound =
  | { t: 'num'; v: number }
  | { t: 'var'; v: 'k' | 'n' }
  | { t: 'op'; op: '+' | '-' | '*' | '/' | '^'; a: Bound; b: Bound }
  | { t: 'neg'; a: Bound };

export class BoundError extends Error {}

/** Parses a bound such as `k*k + k` or `2^k * n`. Throws a BoundError. */
export function parseBound(text: string): Bound {
  const toks = text.match(/\d+|[A-Za-z_][A-Za-z0-9_]*|\*\*|[-+*/^()]|\S/g) ?? [];
  let p = 0;
  const peek = () => toks[p];
  const take = () => toks[p++];
  const fail = (m: string): never => {
    throw new BoundError(m);
  };
  const atom = (): Bound => {
    const t = take();
    if (t === undefined) return fail('the bound ends too early');
    if (/^\d+$/.test(t)) return { t: 'num', v: Number(t) };
    if (t === 'k' || t === 'n') return { t: 'var', v: t };
    if (t === '(') {
      const e = sum();
      if (take() !== ')') fail('expected `)` in the bound');
      return e;
    }
    if (t === '-') return { t: 'neg', a: atom() };
    if (/^[A-Za-z_]/.test(t))
      return fail(
        `\`${t}\` in a bound: a bound uses only k (the source parameter), n (the source size) and integers`,
      );
    return fail(`unexpected \`${t}\` in the bound`);
  };
  const power = (): Bound => {
    const a = atom();
    if (peek() === '^' || peek() === '**') {
      take();
      return { t: 'op', op: '^', a, b: power() };
    }
    return a;
  };
  const product = (): Bound => {
    let a = power();
    while (peek() === '*' || peek() === '/') {
      const op = take() as '*' | '/';
      a = { t: 'op', op, a, b: power() };
    }
    return a;
  };
  const sum = (): Bound => {
    let a = product();
    while (peek() === '+' || peek() === '-') {
      const op = take() as '+' | '-';
      a = { t: 'op', op, a, b: product() };
    }
    return a;
  };
  if (toks.length === 0) fail('expected a bound after `<=`');
  const e = sum();
  if (p < toks.length) fail(`unexpected \`${toks[p]}\` in the bound`);
  return e;
}

/** The names a bound uses. */
export function boundNames(b: Bound): Set<'k' | 'n'> {
  const out = new Set<'k' | 'n'>();
  const walk = (x: Bound) => {
    if (x.t === 'var') out.add(x.v);
    else if (x.t === 'op') {
      walk(x.a);
      walk(x.b);
    } else if (x.t === 'neg') walk(x.a);
  };
  walk(b);
  return out;
}

/** Evaluates a bound; integer division rounds down; a negative exponent counts as 0. */
export function evalBound(b: Bound, env: { k?: number; n?: number }): number {
  switch (b.t) {
    case 'num':
      return b.v;
    case 'var': {
      const v = env[b.v];
      if (v === undefined) throw new BoundError(`\`${b.v}\` has no value here`);
      return v;
    }
    case 'neg':
      return -evalBound(b.a, env);
    case 'op': {
      const a = evalBound(b.a, env);
      const c = evalBound(b.b, env);
      switch (b.op) {
        case '+':
          return a + c;
        case '-':
          return a - c;
        case '*':
          return a * c;
        case '/':
          return c === 0 ? Infinity : Math.floor(a / c);
        case '^':
          return a ** Math.max(0, c);
      }
    }
  }
}

/** A claim of a reduction about its image (M16). */
export interface Claim {
  kind: 'parameter' | 'size';
  /** For `size`: what is counted. */
  measure: 'facts' | 'elements';
  bound: Bound;
  /** The bound as written. */
  text: string;
}

/** The parameter of a problem, if it declares one. */
export function parameterOf(problem: Problem): Problem['parameter'] {
  return problem.parameter;
}

/** The program that derives a problem's parameter from facts, for `parameter { … }`. */
export function assembleParameter(problem: Problem, facts: string[], block?: string) {
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem) || '%', problem.name);
  const sub = problem.subs.find((s) => s.name === 'parameter');
  if (sub) b.sub(problem, sub);
  b.generated(
    'instance',
    problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ') +
      '\n' +
      (facts.map((f) => `${f}.`).join('\n') || '%'),
    block,
  );
  b.generated('projection', '#defined param/1.\n#show.\n#show param/1.');
  return b.build();
}

/**
 * The parameter of an instance given by its ground facts: from the fact
 * named by `parameter p.`, or derived by the `parameter` sub-block. Undefined
 * when the problem has none; an error when there is not exactly one value.
 */
export async function parameterValue(
  problem: Problem,
  facts: string[],
  engine: AspEngine,
  opts: { timeoutMs: number; signal?: AbortSignal; block?: string },
): Promise<
  | { status: 'ok'; value: number }
  | { status: 'none' }
  | { status: 'error' | 'unknown'; message: string; diagnostics: ProjectDiagnostic[] }
> {
  const decl = problem.parameter;
  if (!decl) return { status: 'none' };
  const values = (atoms: string[], pred: string) =>
    atoms.flatMap((a) => {
      const t = parseTerm(a);
      return t.t === 'fun' && t.name === pred && t.args.length === 1 && t.args[0]!.t === 'num'
        ? [t.args[0]!.v]
        : [];
    });
  let found: number[];
  if (decl.kind === 'fact') found = values(facts, decl.pred);
  else {
    const program = assembleParameter(problem, facts, opts.block);
    const r = await engine.solve(
      { program: program.text, models: 2, timeoutMs: opts.timeoutMs },
      opts.signal,
    );
    const diagnostics = mapDiagnostics(program, r.diagnostics, problem.name).filter(
      (d) => d.severity !== 'info',
    );
    if (r.status === 'error')
      return { status: 'error', message: 'clingo reported an error in `parameter`', diagnostics };
    if (r.status === 'unknown')
      return { status: 'unknown', message: 'deriving the parameter timed out', diagnostics };
    if (r.status === 'unsat' || r.models.length !== 1)
      return {
        status: 'error',
        message: `\`parameter\` of \`${problem.name}\` must have exactly one answer set`,
        diagnostics,
      };
    found = values(r.models[0]!, 'param');
  }
  const distinct = [...new Set(found)];
  if (distinct.length !== 1)
    return {
      status: 'error',
      message:
        distinct.length === 0
          ? `the instance has no parameter: no \`${decl.kind === 'fact' ? decl.pred : 'param'}(K)\` with an integer K`
          : `the instance has ${distinct.length} parameter values (${distinct.join(', ')}); it must have one`,
      diagnostics: [],
    };
  return { status: 'ok', value: distinct[0]! };
}

/** The size of an image (or a source) in a measure. */
export function sizeIn(size: { elements: number; facts: number }, measure: Claim['measure']) {
  return measure === 'elements' ? size.elements : size.facts;
}

/** Exponent of the growth of y in x, by least squares on logarithms; undefined with too little data. */
export function fitExponent(points: { x: number; y: number }[]): number | undefined {
  const pts = points.filter((p) => p.x > 0 && p.y > 0);
  const xs = new Set(pts.map((p) => p.x));
  if (xs.size < 3) return undefined;
  const lx = pts.map((p) => Math.log(p.x));
  const ly = pts.map((p) => Math.log(p.y));
  const mx = lx.reduce((a, b) => a + b, 0) / lx.length;
  const my = ly.reduce((a, b) => a + b, 0) / ly.length;
  let num = 0;
  let den = 0;
  lx.forEach((x, k) => {
    num += (x - mx) * (ly[k]! - my);
    den += (x - mx) ** 2;
  });
  return den === 0 ? undefined : num / den;
}

/** The growth of the image's size per value of k, and whether it looks like n^g(k). */
export interface Growth {
  /** Per value of k with at least three distinct source sizes: the fitted exponent. */
  byK: { k: number; exponent: number; instances: number }[];
  /** True if the exponent grows with k: rising over three or more values of k by at least 1 in all. */
  warn: boolean;
}

/**
 * Fits, for each value of the source parameter, the exponent of the image's
 * size (elements) in the source's size (elements).
 */
export function fitGrowth(rows: { k: number; n: number; size: number }[]): Growth {
  const groups = new Map<number, { x: number; y: number }[]>();
  for (const r of rows) {
    if (!groups.has(r.k)) groups.set(r.k, []);
    groups.get(r.k)!.push({ x: r.n, y: r.size });
  }
  const byK: Growth['byK'] = [];
  for (const [k, pts] of [...groups].sort((a, b) => a[0] - b[0])) {
    const e = fitExponent(pts);
    if (e !== undefined)
      byK.push({ k, exponent: Math.round(e * 100) / 100 || 0, instances: pts.length });
  }
  const rising =
    byK.length >= 3 &&
    byK.every((g, i) => i === 0 || g.exponent > byK[i - 1]!.exponent + 0.25) &&
    byK[byK.length - 1]!.exponent - byK[0]!.exponent >= 1;
  return { byK, warn: rising };
}

/** Canonical facts, for counting. */
export const canonical = (facts: string[]) => facts.map((f) => showTerm(parseTerm(f)));
