// Kinds of reduction beyond Karp reductions (milestone 13): `expect` with
// several values (parsimonious, levin, pls), `witnesses all`, `depends`
// statements, and `count(…)` in properties. The examples of the gallery are
// golden tests; here each check is also shown to fail when it should.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  checkProject,
  composeContext,
  DEFAULT_LIMITS,
  getBlock,
  lint,
  parseProject,
  runTest,
  testOptions,
  type Project,
  type TestResult,
} from '../src/index';
import { exampleText } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

const project = (text: string) => {
  const p = parseProject(text, 'p.gdg');
  expect(p.diagnostics).toEqual([]);
  return p;
};

function run(p: Project, name: string): Promise<TestResult> {
  return runTest(getBlock(p, name, 'test')!, composeContext(p, pool), {
    concurrency: pool.size,
  });
}

const errors = (text: string) =>
  parseProject(text, 'p.gdg').diagnostics.filter((d) => d.severity === 'error');

const SAT4 = exampleText('sat4_to_sat3');
const LEVIN = exampleText('sat3_to_col3_levin');
const PLS = exampleText('naeflip_to_cutflip');
const CI = exampleText('unsat_to_ci');
const PAC = exampleText('dnf_to_mdnf');

describe('the language of reduction kinds', () => {
  const withExpect = (values: string) =>
    SAT4.replace('  expect parsimonious, levin.\n', `  expect ${values}.\n`);

  it('reads several expect values, and resolves them', () => {
    const p = project(SAT4);
    const t = getBlock(p, 'counts', 'test')!;
    expect(t.options.find((o) => o.name === 'expect')!.args).toEqual(['parsimonious', 'levin']);
    const o = testOptions(t, undefined, DEFAULT_LIMITS);
    expect(o).toMatchObject({ expect: 'equivalent', parsimonious: true, levin: true, pls: false });
  });

  it('rejects combinations that make no sense', () => {
    expect(errors(withExpect('equivalent, yes_to_yes'))[0]!.message).toMatch(/at most one/);
    expect(errors(withExpect('pls, levin'))[0]!.message).toMatch(/cannot be combined/);
    expect(errors(withExpect('parsimonious, no_to_no'))[0]!.message).toMatch(
      /includes `equivalent`/,
    );
    expect(errors(withExpect('levin, levin'))[0]!.message).toMatch(/given twice/);
    expect(errors(withExpect('levin parsimonious'))[0]!.message).toMatch(/malformed/);
    expect(errors(withExpect('equivalent, parsimonious'))).toEqual([]);
  });

  it('makes pls check the yes direction, and reads witnesses all', () => {
    const p = project(PLS);
    const o = testOptions(getBlock(p, 'optima', 'test')!, undefined, DEFAULT_LIMITS);
    expect(o).toMatchObject({ expect: 'yes_to_yes', pls: true, witnesses: 'all' });
  });

  it('reads depends statements, with `nothing` for an empty list', () => {
    const red = getBlock(project(CI), 'unsat_to_ci', 'reduction')!;
    expect(
      red.depends.map((d) => [d.targets.map((r) => r.name), d.sources.map((r) => r.name)]),
    ).toEqual([
      [['var', 'clause', 'lit'], ['dim']],
      [['query'], ['clause', 'lit']],
    ]);
    const none = project(CI.replace('depends query on clause, lit.', 'depends query on nothing.'));
    expect(getBlock(none, 'unsat_to_ci', 'reduction')!.depends[1]!.sources).toEqual([]);
    expect(
      errors(CI.replace('depends query on clause, lit.', 'depends query.'))[0]!.message,
    ).toMatch(/expected `depends/);
    expect(
      errors(CI.replace('depends query on clause, lit.', 'depends query on clause lit.'))[0]!
        .message,
    ).toMatch(/expected `,`/);
  });

  it('L15: a depends statement names instance predicates of its problems', () => {
    const p = project(
      CI.replace('depends query on clause, lit.', 'depends query, true on clause, x.'),
    );
    expect(lint(p).map((d) => [d.code, d.message])).toEqual([
      ['L15', '`true` is not an instance predicate of `ci`'],
      ['L15', '`x` is not an instance predicate of `unsat3`'],
    ]);
  });

  it('L16: expect levin and pls need their witness maps; parsimonious needs the concrete level', () => {
    const noBackward = LEVIN.replace(/ {2}backward concrete \{[\s\S]*?\n {2}\}\n/, '');
    expect(lint(project(noBackward)).map((d) => d.code)).toEqual(['L16', 'L16']);
    const plsNoMap = PLS.replace(/ {2}backward concrete \{[\s\S]*?\n {2}\}\n/, '');
    expect(lint(project(plsNoMap)).map((d) => d.code)).toEqual(['L16']);
    const abstract = SAT4.replace(
      '  expect parsimonious, levin.\n',
      '  expect parsimonious, levin.\n  mode abstract.\n',
    );
    expect(lint(project(abstract)).map((d) => d.code)).toEqual(['L16']);
  });

  it('L11: no counting or witness kinds on a quantified problem', () => {
    const p = project(
      CI.replace('  sample 300 seed 3.', '  sample 300 seed 3.\n  expect parsimonious.'),
    );
    expect(lint(p).map((d) => d.code)).toEqual(['L11']);
  });
});

describe('parsimonious reductions', () => {
  it('counts solutions on both sides and passes the parsimonious reduction', async () => {
    const r = await run(project(SAT4), 'counts');
    expect(r.status).toBe('tested');
    expect(r.message).toContain('the numbers of solutions agree on 281 yes-instances');
    const yes = r.rows.filter((x) => x.source === 'yes');
    expect(yes.every((x) => x.counts!.source === x.counts!.target)).toBe(true);
    expect(Math.max(...yes.map((x) => x.counts!.source!))).toBeGreaterThan(1);
    expect(r.rows.filter((x) => x.source === 'no').every((x) => x.counts!.source === 0)).toBe(true);
  });

  it('finds the textbook split not parsimonious', async () => {
    const p = project(
      SAT4.replace(
        'expect equivalent.            % try `expect parsimonious.`',
        'expect parsimonious.',
      ),
    );
    const r = await run(p, 'naive');
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['count-mismatch']);
    const bad = r.rows.find((x) => x.outcome === 'fail')!;
    expect(bad.counts!.target).toBeGreaterThan(bad.counts!.source!);
    expect(bad.failures[0]!.message).toMatch(/not parsimonious/);
  });

  it('count(…) in a property counts the solutions of a gadget', async () => {
    const report = await checkProject(project(SAT4), pool, { tests: false });
    const status = (name: string) => report.objects.find((o) => o.name === name)!.status;
    expect(status('split4_unique')).toBe('verified');
    expect(status('naive4_not_unique')).toBe('verified');
    // the naive split is not unique: the same bound fails on it
    const p = project(
      SAT4 +
        `\nproperty naive4_unique on naive4 {
  forall A, B, C, D in {tt, ff}:
    count(state(in(1),A), state(in(2),B), state(in(3),C), state(in(4),D)) <= 1.
}\n`,
    );
    const again = await checkProject(p, pool, { tests: false, only: 'naive4_unique' });
    const o = again.objects.find((x) => x.name === 'naive4_unique')!;
    expect(o.status).toBe('refuted');
    expect(JSON.stringify(o)).toContain('= 2');
  });
});

describe('Levin reductions', () => {
  it('passes a total forward map', async () => {
    const r = await run(project(LEVIN), 'levin_tiny');
    expect(r.status).toBe('tested');
    expect(r.message).toContain('every forward map gave a whole target solution');
  });

  it('fails a partial forward map that would pass without levin', async () => {
    const partial = LEVIN.replace(/ {4}% the value of literal I[\s\S]*?\n {2}\}\n/, '  }\n');
    const r = await run(project(partial), 'levin_tiny');
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['forward-not-solution']);
    const lax = await run(
      project(partial.replace(/expect levin\./g, 'expect equivalent.')),
      'levin_tiny',
    );
    expect(lax.status).toBe('tested');
  });
});

describe('PLS reductions', () => {
  it('maps every local optimum of the image back', async () => {
    const r = await run(project(PLS), 'optima');
    expect(r.status).toBe('tested');
    expect(r.summary.source.no).toBe(0);
    expect(r.message).toContain('every solution of every image mapped back');
  });

  it('finds a local optimum that maps to none when the weights do not match', async () => {
    const r = await run(project(PLS.replace('wt(e,2*w).', 'wt(e,w).')), 'optima');
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['backward-not-solution']);
  });

  it('reports a source instance without a solution', async () => {
    // a broken encoding: no assignment is a local optimum
    const r = await run(
      project(
        PLS.replace(':- gain(X,G), G > 0.\n  }\n  view', ':- gain(X,G), G >= 0.\n  }\n  view'),
      ),
      'optima',
    );
    expect(r.status).toBe('refuted');
    expect(r.summary.kinds['no-solution']).toBeGreaterThan(0);
  });
});

describe('depends statements', () => {
  it('holds for the compilability reduction', async () => {
    const r = await run(project(CI), 'fixed_part');
    expect(r.status).toBe('tested');
    expect(r.summary.depends).toEqual([
      { text: 'depends var, clause, lit on dim', groups: 2, compared: 2, failed: 0 },
      { text: 'depends query on clause, lit', groups: 288, compared: 12, failed: 0 },
    ]);
  });

  it('fails when the fixed part of the image reads the varying part', async () => {
    const bad = CI.replace(
      / {4}pat\(cv\(\(V,S\)\)\) .*\n {4}pat\(cv\(\(V,S\),\(W,T\)\)\) .*\n {4}pat\(cv\(\(V,S\),\(W,T\),\(U,R\)\)\) .*\n/,
      '    pat(P) :- of(_,P).\n',
    );
    const r = await run(project(bad), 'fixed_part');
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['dependency']);
    const f = r.rows.find((x) => x.outcome === 'fail')!.failures[0]!;
    expect(f.message).toMatch(/agree on dim, but their images differ on var, clause, lit/);
    // the decision is still right: only the dependency is broken
    expect(r.summary.kinds['no-to-yes']).toBeUndefined();
  });

  it('says when a statement was not exercised', async () => {
    const r = await run(
      project(
        CI.replace('depends query on clause, lit.', 'depends query on lit, dim, clause.').replace(
          'sample 300 seed 3.',
          'sample 5 seed 3.',
        ),
      ),
      'fixed_part',
    );
    expect(r.message).toContain('depends query on lit, dim, clause: not exercised');
  });

  it('checks concepts and examples separately in the PAC example', async () => {
    const r = await run(project(PAC), 'pairs');
    expect(r.status).toBe('tested');
    expect(r.summary.depends!.map((d) => d.compared)).toEqual([1, 64, 4]);
    // an example image that reads the concept breaks `depends val on val, var`
    const bad = PAC.replace(
      'out(val(n(X))) :- var(X), not val(X).',
      'out(val(n(X))) :- var(X), not val(X).\n    out(val(n(X))) :- lit(_,X,neg).',
    );
    const b = await run(project(bad), 'pairs');
    expect(b.summary.depends![2]!.failed).toBeGreaterThan(0);
  });
});
