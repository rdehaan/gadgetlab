// Parameterised complexity (milestone 16): parameters of problems, the claims
// `parameter <= …` and `size <= …` of reductions, and the FPT growth warning.
// Acceptance: the examples pass; the kernel without its high-degree rule fails
// its size bound; a reduction that doubles k fails `parameter <= k`; the FPT
// warning fires on an n^k-sized construction and not on the examples.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  boundNames,
  composeContext,
  evalBound,
  fitGrowth,
  getBlock,
  gridScene,
  viewOf,
  lint,
  loadProject,
  parseBound,
  parseProject,
  runTest,
  type Project,
  type TestResult,
} from '../src/index';
import { diskLoader, exampleText } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

/** Loads a project text that may include `std:` files. */
const load = (text: string) =>
  loadProject('p.gdg', (p) => (p === 'p.gdg' ? Promise.resolve(text) : diskLoader(p)));

function run(p: Project, name: string): Promise<TestResult> {
  return runTest(getBlock(p, name, 'test')!, composeContext(p, pool), { concurrency: pool.size });
}

describe('bounds', () => {
  it('parse and evaluate', () => {
    const b = parseBound('k*k + k');
    expect(evalBound(b, { k: 3 })).toBe(12);
    expect(evalBound(parseBound('2^k * n - (k + 1)'), { k: 3, n: 5 })).toBe(36);
    expect(evalBound(parseBound('n / 2'), { n: 5 })).toBe(2);
    expect([...boundNames(parseBound('k + 1'))]).toEqual(['k']);
    expect(() => parseBound('m + 1')).toThrow(/uses only k/);
    expect(() => parseBound('k +')).toThrow(/ends too early/);
  });

  it('fit the growth per value of k', () => {
    const rows = [1, 2, 3].flatMap((k) => [2, 3, 4, 5].map((n) => ({ k, n, size: n ** k })));
    const g = fitGrowth(rows);
    expect(g.byK.map((x) => x.exponent)).toEqual([1, 2, 3]);
    expect(g.warn).toBe(true);
    const flat = [1, 2, 3].flatMap((k) => [2, 3, 4, 5].map((n) => ({ k, n, size: k * k * n * n })));
    expect(fitGrowth(flat).warn).toBe(false);
  });
});

describe('the language', () => {
  const base = exampleText('clique_to_mcclique');
  it('reads parameters and claims', () => {
    const p = parseProject(base, 'p.gdg');
    expect(p.diagnostics).toEqual([]);
    expect(getBlock(p, 'clique', 'problem')!.parameter).toMatchObject({ kind: 'fact', pred: 'k' });
    const red = getBlock(p, 'clique_to_mcclique', 'reduction')!;
    expect(red.claims.map((c) => [c.kind, c.measure, c.bound])).toEqual([
      ['parameter', 'facts', 'k'],
      ['size', 'elements', 'k*n'],
    ]);
    expect(lint(p)).toEqual([]);
  });

  it('rejects malformed claims', () => {
    const errs = (line: string) =>
      parseProject(base.replace('  parameter <= k.  ', `  ${line}  `), 'p.gdg').diagnostics.map(
        (d) => d.message,
      );
    expect(errs('parameter <= q.')[0]).toMatch(/only k/);
    expect(errs('parameter elements <= k.')[0]).toMatch(/takes no measure/);
    expect(errs('size elements <= k. size elements <= k.')[0]).toMatch(/given twice/);
  });

  it('L18: parameters that do not fit, and claims without parameters', () => {
    const codes = (text: string) =>
      lint(parseProject(text, 'p.gdg'))
        .filter((d) => d.code === 'L18')
        .map((d) => d.message);
    expect(codes(base.replace('  parameter k.\n', '  parameter node.\n'))[0]).toMatch(
      /needs an instance predicate `node\(int\)`/,
    );
    // without the target's parameter, `parameter <= k` cannot be checked
    const noTarget = base.replace(/(problem mcclique \{\n[^\n]*\n) {2}parameter k\.\n/, '$1');
    expect(codes(noTarget).some((m) => /needs a parameter of the target/.test(m))).toBe(true);
    const noSource = base.replace(/(problem clique \{\n[^\n]*\n) {2}parameter k\.\n/, '$1');
    expect(codes(noSource).some((m) => /declares no parameter/.test(m))).toBe(true);
    const sub = base.replace('  parameter k.\n', '  parameter { other(1). }\n');
    expect(codes(sub)[0]).toMatch(/must derive `param\(N\)`/);
  });
});

describe('the grid view', () => {
  it('places cells and marks the picked pairs', async () => {
    const p = await loadProject('std:gridtiling', diskLoader);
    const problem = getBlock(p, 'gridtiling', 'problem')!;
    const spec = viewOf(problem).grid!;
    expect(spec).toEqual({ pred: 'coord', cell: 0, row: 1, col: 2 });
    const scene = gridScene(
      problem,
      spec,
      [
        'cell(a)',
        'cell(b)',
        'coord(a,1,1)',
        'coord(b,1,2)',
        'option(a,1,1)',
        'option(a,2,2)',
        'option(b,2,1)',
      ],
      ['pick(a,2,2)', 'pick(b,2,1)'],
    );
    expect(scene.rows).toEqual([1]);
    expect(scene.cols).toEqual([1, 2]);
    expect(scene.cells.find((c) => c.name === 'a')!.entries).toEqual([
      { pred: 'option', text: '1:1', marked: false, witnessOnly: false },
      { pred: 'option', text: '2:2', marked: true, witnessOnly: false },
    ]);
    expect(scene.painted).toBe(true);
  });
});

describe('claims checked by tests', () => {
  it('the kernel without its high-degree rule fails its size bound', async () => {
    const broken = exampleText('vc_kernel')
      .replace(
        '    high(X) :- node(X), k(K), #count { Y : nb(X,Y), Y != X } > K.\n    loop(X)',
        '    loop(X)',
      )
      .replace('    too_big :- left(L), k(K), #count { X,Y : keep(X,Y) } > L * K.\n', '');
    const p = await load(broken);
    const r = await run(p, 'vc_kernel_all');
    expect(r.status).toBe('refuted');
    expect(r.summary.kinds['size-bound']).toBeGreaterThan(0);
    expect(r.summary.claims!.find((c) => c.text.startsWith('size'))!.failed).toBeGreaterThan(0);
    expect(r.message).toMatch(/size above its bound/);
  }, 120_000);

  it('a reduction that doubles k fails parameter <= k', async () => {
    const doubled = exampleText('clique_to_mcclique').replace(
      '    out(k(K)) :- k(K).',
      '    out(k(2*K)) :- k(K).',
    );
    const r = await run(parseProject(doubled, 'p.gdg'), 'tiny');
    expect(r.status).toBe('refuted');
    expect(r.summary.kinds['parameter-bound']).toBeGreaterThan(0);
    const row = r.rows.find((x) => x.failures.some((f) => f.kind === 'parameter-bound'))!;
    expect(row.parameter!.target).toBe(2 * row.parameter!.source!);
  }, 120_000);
});

describe('the FPT warning', () => {
  it('fires on an image of size n^k', async () => {
    const text = `gadgetlab 1
problem clique {
  instance { node(elem). k(int). }
  witness  { in(elem). }
  encoding { { in(X) } :- node(X). }
  parameter k.
}
problem blob {
  instance { node(elem). k(int). }
  witness  { }
  encoding { }
  parameter k.
}
% one target node per sequence of k source nodes: n^k of them
reduction tuples : clique -> blob {
  rules {
    seq(1, X) :- node(X).
    seq(L + 1, (S, X)) :- seq(L, S), node(X), k(K), L < K.
    out(node(S)) :- seq(K, S), k(K).
    out(k(K)) :- k(K).
  }
}
test growth on tuples {
  instances { 1 { size(2..5) } 1. 1 { k(1..3) } 1. node(n(1..N)) :- size(N). }
  limit 0.
  mode concrete.
}
`;
    const r = await run(parseProject(text, 'p.gdg'), 'growth');
    expect(r.status).toBe('tested');
    expect(r.summary.growth!.byK.map((g) => [g.k, g.exponent])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(r.summary.warnings![0]).toMatch(/looks like n\^g\(k\), not f\(k\)·poly\(n\)/);
    expect(r.message).toMatch(/warning: the image's size looks like/);
  }, 120_000);

  it('does not fire on the examples', async () => {
    for (const [name, test] of [
      ['vc_kernel', 'vc_kernel_growth'],
      ['mcclique_to_gridtiling', 'mcclique_to_gridtiling_two'],
    ] as const) {
      const r = await run(await load(exampleText(name)), test);
      expect(r.status, name).toBe('tested');
      expect(r.summary.warnings, name).toBeUndefined();
    }
  }, 300_000);
});
