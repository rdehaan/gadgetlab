// Reductions and bounded tests (spec §6, milestone 6): expansion, the
// per-instance pipeline in concrete, abstract and both modes, the four
// witness maps, and the acceptance checks of spec §12 on the worked example.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  abstractTarget,
  aliasFacts,
  checkProject,
  collapseGroups,
  derivedOverlay,
  instanceFacts,
  overlayAtoms,
  reductionView,
  composeContext,
  expand,
  generateInstances,
  getBlock,
  groundRules,
  parseProject,
  runTest,
  saveInstance,
  testEnv,
  testOptions,
  ComposeError,
  DEFAULT_LIMITS,
  type Project,
  type TestResult,
} from '../src/index';
import { exampleText } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

const EXAMPLE = exampleText('sat3_to_col3');
const BUDGET = readFileSync(new URL('./fixtures/budget.gdg', import.meta.url), 'utf8');

const project = (text: string) => {
  const p = parseProject(text, 'p.gdg');
  expect(p.diagnostics).toEqual([]);
  return p;
};

function run(p: Project, name: string, limits = {}): Promise<TestResult> {
  const ctx = composeContext(p, pool, { limits });
  return runTest(getBlock(p, name, 'test')!, ctx, { concurrency: pool.size });
}

/** One clause over three variables: (x1 or not x2 or x3). */
const ONE_CLAUSE = [
  'var(x(1))',
  'var(x(2))',
  'var(x(3))',
  'clause(c(1))',
  'lit(c(1),1,x(1),pos)',
  'lit(c(1),2,x(2),neg)',
  'lit(c(1),3,x(3),pos)',
];

describe('expansion', () => {
  const p = project(EXAMPLE);
  const red = getBlock(p, 'sat3_to_col3', 'reduction')!;

  it('grounds the rules on a source instance and reads placements and glue', async () => {
    const parts = await groundRules(red, ONE_CLAUSE, composeContext(p, pool));
    expect(parts.places.map((x) => `${x.gadget.name} ${x.key}`)).toEqual([
      'clause3 c(c(1))',
      'palette pal',
      'varg v(x(1))',
      'varg v(x(2))',
      'varg v(x(3))',
    ]);
    // three literals, and three palette ports for each of the four other instances
    expect(parts.glue).toHaveLength(3 + 4 * 3);
    expect(parts.out).toEqual([]);
  });

  it('flattens as for a composite: glued ports are one element, named by the least member', async () => {
    const { flat } = await expand(red, ONE_CLAUSE, composeContext(p, pool));
    const facts = flat.facts.map((f) => JSON.stringify(f)).length;
    // palette 3 + three variable gadgets 2 each + the clause's two or2: x, y and out each
    const elements = new Set(flat.aliases.values());
    expect(elements.size).toBe(3 + 3 * 2 + 6);
    expect(facts).toBeGreaterThan(0);
    // the palette is shared: every `t` port is the same element
    const t = flat.aliases.get('at(pal,t)');
    expect(t).toBe('at(pal,t)'); // constants come before function terms
    for (const i of ['v(x(1))', 'v(x(2))', 'v(x(3))', 'c(c(1))'])
      expect(flat.aliases.get(`at(${i},t)`)).toBe(t);
    // a literal: port `neg` of x2 is input 2 of the clause, also under its nested name
    const lit = flat.aliases.get('at(v(x(2)),neg)');
    expect(flat.aliases.get('at(c(c(1)),in(2))')).toBe(lit);
    expect(flat.aliases.get('at(c(c(1)),at(o1,b))')).toBe(lit);
    // provenance leads back to the gadget instance
    expect(flat.provenance.get(lit!)).toMatchObject({ path: ['c(c(1))'] });
    // no element is left unglued by mistake: the palette triangle appears once
    const edges = flat.facts.filter((f) => f.name === 'edge').map((f) => f.args.length);
    expect(edges.length).toBe(3 + 3 * 3 + 2 * 5 + 2);
  });

  it('reports rules without exactly one answer set as L06', async () => {
    const bad = project(EXAMPLE.replace('place(palette, pal).', '{ place(palette, pal) }.'));
    const r = getBlock(bad, 'sat3_to_col3', 'reduction')!;
    // lint flags the choice rule; the ground-time check says the same
    const err = await groundRules(r, ONE_CLAUSE, composeContext(bad, pool)).catch((e) => e);
    expect(err).toBeInstanceOf(ComposeError);
    expect((err as ComposeError).diagnostics.map((d) => d.code)).toContain('L06');
  });

  it('reports unknown gadgets and ports at ground time (L07) and wrong `out` facts (L05)', async () => {
    const ctxOf = (text: string) => {
      const q = parseProject(text, 'p.gdg');
      return [getBlock(q, 'sat3_to_col3', 'reduction')!, composeContext(q, pool)] as const;
    };
    const [r1, c1] = ctxOf(
      EXAMPLE.replace('glue((v(X),S), (c(C),in(I)))', 'glue((v(X),S), (c(C),inp(I)))'),
    );
    const e1 = (await groundRules(r1, ONE_CLAUSE, c1).catch((e) => e)) as ComposeError;
    expect(e1.diagnostics[0]).toMatchObject({ code: 'L07', block: 'sat3_to_col3' });
    expect(e1.message).toContain('has no port `inp(1)`');
    const [r2, c2] = ctxOf(
      EXAMPLE.replace('place(palette, pal).', 'place(palette, pal). out(colour(x)).'),
    );
    const e2 = (await expand(r2, ONE_CLAUSE, c2).catch((e) => e)) as ComposeError;
    expect(e2.diagnostics[0]).toMatchObject({ code: 'L05' });
  });

  it('builds the contract-level program, with `out` facts as the self child', async () => {
    const b = project(BUDGET);
    const r = getBlock(b, 'pick_to_cover', 'reduction')!;
    const ctx = composeContext(b, pool);
    const source = ['item(a)', 'item(b)', 'must(a)', 'cap(2)'];
    const parts = await groundRules(r, source, ctx);
    expect(parts.places.map((x) => [x.key, x.params])).toEqual([
      ['c(b)', {}],
      ['m(a)', { w: 0 }],
    ]);
    expect(parts.out.map((f) => JSON.stringify(f)).length).toBe(3);
    const abs = await abstractTarget(r, source, parts, ctx);
    expect(abs.instances).toEqual(['c(b)', 'm(a)', 'self']);
    expect(abs.program.text).toContain('gl_inst(self,gl_self).');
    expect(abs.program.text).toContain('out(budget(3)).');
    expect(abs.program.text).toContain('#sum { C,I : child(I, summary(cost,C)) } > K.');
    const solved = await pool.solve({ program: abs.program.text, models: 0, project: true });
    // b may be on or off; a and the hub are forced on: two interface states
    expect(solved.models).toHaveLength(2);
  });
});

describe('test options and instance families', () => {
  it('fills in the defaults of spec §6', () => {
    const p = project(BUDGET);
    const target = getBlock(p, 'cover', 'problem')!;
    expect(testOptions(getBlock(p, 'all', 'test')!, target, { ...DEFAULT_LIMITS })).toEqual({
      limit: 1000,
      timeoutMs: 10_000,
      expect: 'equivalent',
      parsimonious: false,
      levin: false,
      pls: false,
      mode: 'both',
      witnesses: 20,
      seed: 0,
    });
    const q = project(EXAMPLE.replace('expect equivalent.', 'timeout 3. witnesses 5.'));
    expect(
      testOptions(getBlock(q, 'small', 'test')!, undefined, { ...DEFAULT_LIMITS }),
    ).toMatchObject({
      sample: { n: 2000, seed: 1 },
      timeoutMs: 3000,
      witnesses: 5,
      seed: 1,
    });
  });

  it('enumerates a generator, projected to the source signature, and knows when it is exhausted', async () => {
    const p = project(BUDGET);
    const ctx = composeContext(p, pool);
    const env = testEnv(getBlock(p, 'all', 'test')!, ctx);
    const family = await generateInstances(env.test, env.source, env.opts, ctx);
    expect(family.instances).toHaveLength(32);
    expect(family.complete).toBe(true);
    expect(family.instances[0]!.facts.every((f) => /^(item|must|cap)\(/.test(f))).toBe(true);
    const few = project(
      BUDGET.replace('1 { cap(0..3) } 1.\n  }', '1 { cap(0..3) } 1.\n  }\n  limit 5.'),
    );
    const env2 = testEnv(getBlock(few, 'all', 'test')!, composeContext(few, pool));
    const f2 = await generateInstances(env2.test, env2.source, env2.opts, env2.ctx);
    expect(f2.instances).toHaveLength(5);
    expect(f2.complete).toBe(false);
  });

  it('samples reproducibly for a seed', async () => {
    const text = BUDGET.replace(
      '1 { cap(0..3) } 1.\n  }',
      '1 { cap(0..3) } 1.\n  }\n  sample 6 seed 7.',
    );
    const draw = async (t: string) => {
      const p = project(t);
      const env = testEnv(getBlock(p, 'all', 'test')!, composeContext(p, pool));
      return (await generateInstances(env.test, env.source, env.opts, env.ctx)).instances;
    };
    const a = await draw(text);
    expect(a).toHaveLength(6);
    expect(await draw(text)).toEqual(a);
    expect(await draw(text.replace('seed 7', 'seed 8'))).not.toEqual(a);
  });

  it('reads named instance blocks', async () => {
    const p = project(BUDGET);
    const env = testEnv(getBlock(p, 'named', 'test')!, composeContext(p, pool));
    const family = await generateInstances(env.test, env.source, env.opts, env.ctx);
    expect(family.instances.map((i) => i.name)).toEqual(['two_of_three', 'too_many']);
    expect(family.instances[0]!.facts).toEqual([
      'cap(2)',
      'item(a)',
      'item(b)',
      'item(c)',
      'must(a)',
      'must(b)',
    ]);
  });
});

describe('the test pipeline', () => {
  it('passes a correct reduction in mode both, with all four witness maps', async () => {
    const r = await run(project(BUDGET), 'all');
    expect(r.status).toBe('tested');
    expect(r.summary).toMatchObject({
      instances: 32,
      decided: 32,
      source: { yes: 20, no: 12 },
      target: { yes: 20, no: 12 },
      failures: 0,
      timeouts: 0,
      levels: ['concrete', 'abstract'],
      complete: true,
    });
    expect(Object.keys(r.summary.maps).sort()).toEqual([
      'backward abstract',
      'backward concrete',
      'forward abstract',
      'forward concrete',
    ]);
    expect(Object.values(r.summary.maps).every((m) => m.checked > 0 && m.failed === 0)).toBe(true);
    expect(r.message).toMatch(/^20 yes, 12 no \(all the instances there are\); no counterexample/);
    const row = r.rows.find((x) => x.facts.join(' ') === 'cap(1) item(a) item(b) item(c) must(a)')!;
    expect(row).toMatchObject({
      source: 'yes',
      concrete: 'yes',
      abstract: 'yes',
      outcome: 'pass',
      sourceSize: { elements: 3, facts: 5 },
      // three gadget ports and the hub; node x 4, want x 2, budget
      targetSize: { elements: 4, facts: 7 },
    });
  });

  it('finds a yes-instance mapped to a no-instance when a parameter is not passed', async () => {
    const r = await run(project(BUDGET.replace('param(m(X), w, 0)   :- must(X).', '')), 'all');
    expect(r.status).toBe('refuted');
    expect(r.summary.kinds['yes-to-no']).toBeGreaterThan(0);
    expect(r.summary.kinds['no-to-yes']).toBeUndefined();
    const bad = r.rows.find((x) => x.failures.some((f) => f.kind === 'yes-to-no'))!;
    expect(bad).toMatchObject({ source: 'yes', concrete: 'no', abstract: 'no' });
    // reported once: the abstract level agrees with the concrete one
    expect(bad.failures).toMatchObject([{ kind: 'yes-to-no', level: 'concrete' }]);
  });

  it('checks only the direction that `expect` names', async () => {
    const broken = BUDGET.replace('param(m(X), w, 0)   :- must(X).', '');
    const t = (e: string) =>
      broken.replace('1 { cap(0..3) } 1.\n  }', `1 { cap(0..3) } 1.\n  }\n  expect ${e}.`);
    // the forward maps of the broken reduction fail too; look at the answers only
    const kinds = async (e: string) => (await run(project(t(e)), 'all')).summary.kinds;
    expect((await kinds('no_to_no'))['yes-to-no']).toBeUndefined();
    expect((await kinds('yes_to_yes'))['yes-to-no']).toBeGreaterThan(0);
  });

  it('reports a disagreement between abstract and concrete as its own failure kind', async () => {
    // the wanted node is written with `out` on a cell's port: the cell and the
    // `self` child both count it in their cost summary, so the summed cost is wrong
    const text = BUDGET.replace(
      'place(forced, m(X)) :- must(X).',
      'place(cell, m(X)) :- must(X). out(want(at(m(X),p))) :- must(X).',
    )
      .replace('param(m(X), w, 0)   :- must(X).', '')
      .replace(/ {2}forward concrete \{[\s\S]*?\n {2}\}\n(?=\}\n\ntest all)/, '')
      .replace(/ {2}forward abstract \{[\s\S]*?\n {2}\}\n/, '')
      .replace(/ {2}backward concrete \{[\s\S]*?\n {2}\}\n/, '')
      .replace(/ {2}backward abstract \{[\s\S]*?\n {2}\}\n/, '');
    const r = await run(project(text), 'all');
    expect(r.status).toBe('refuted');
    expect(r.summary.kinds).toEqual({ 'abstract-concrete': r.summary.failures });
    const bad = r.rows.find((x) => x.outcome === 'fail')!;
    expect(bad).toMatchObject({ source: 'yes', concrete: 'yes', abstract: 'no' });
  });

  it('runs abstractly on stubs, and says which contracts it trusted', async () => {
    const text = BUDGET.replace(
      /gadget cell : cover \{[\s\S]*?\n\}\n/,
      `gadget cell : cover stub { ports { p. } }
contract cell_spec on cell exact {
  table { state(p,on) summary(cost,1). state(p,off) summary(cost,0). }
}
`,
    )
      .replace(/ {2}forward concrete \{[\s\S]*?\n {2}\}\n/, '')
      .replace(/ {2}backward concrete \{[\s\S]*?\n {2}\}\n/, '');
    const p = project(text);
    const r = await run(p, 'all');
    expect(r.status).toBe('tested');
    expect(r.summary.levels).toEqual(['abstract']);
    expect(r.stubs).toEqual(['cell']);
    expect(r.message).toContain('abstract level only');
    expect(r.message).toContain('cell');
    expect(r.rows.every((x) => x.concrete === undefined && x.abstract !== undefined)).toBe(true);
    // in mode concrete there is nothing to run
    const c = await run(
      project(text.replace('1 { cap(0..3) } 1.\n  }', '1 { cap(0..3) } 1.\n  }\n  mode concrete.')),
      'all',
    );
    expect(c.status).toBe('error');
    expect(c.message).toContain('needs implementations of `cell`');
  });

  it('gives Unknown, never Tested, when no instance is decided in time', async () => {
    const p = project(
      BUDGET.replace(
        'instances from two_of_three, too_many.',
        'instances from two_of_three.\n  timeout 7.',
      ),
    );
    // an engine on which every call of the test (timeout 7 s) runs out of time
    const slow = {
      version: pool.version,
      solve: (req: SolveRequest, signal?: AbortSignal): Promise<SolveResult> =>
        req.timeoutMs === 7000
          ? Promise.resolve({
              status: 'unknown',
              models: [],
              exhausted: false,
              diagnostics: [],
              stats: { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 },
            })
          : pool.solve(req, signal),
    };
    const r = await runTest(getBlock(p, 'named', 'test')!, composeContext(p, slow));
    expect(r.status).toBe('unknown');
    expect(r.summary.timeouts).toBe(1);
    expect(r.rows[0]).toMatchObject({ outcome: 'unknown', source: 'unknown' });
  });

  it('says so when a direction was not exercised', async () => {
    const r = await run(
      project(
        BUDGET.replace('instances from two_of_three, too_many.', 'instances from two_of_three.'),
      ),
      'named',
    );
    expect(r.status).toBe('tested');
    expect(r.message).toContain('no no-instance among them');
  });

  it('streams one progress event per instance', async () => {
    const p = project(BUDGET);
    const seen: number[] = [];
    const ctx = composeContext(p, pool);
    await runTest(getBlock(p, 'all', 'test')!, ctx, {
      concurrency: pool.size,
      onProgress: (e) => seen.push(e.done),
    });
    expect(seen).toEqual(Array.from({ length: 32 }, (_, k) => k + 1));
  });

  it('keeps the solver calls of one instance for check export', async () => {
    const r = await run(project(BUDGET), 'named');
    const labels = r.calls.map((c) => c.label);
    expect(labels[0]).toBe('instance 1: decide the source instance');
    expect(labels).toContain('instance 1: decide the target instance (concrete)');
    expect(labels).toContain('instance 1: decide the target instance (abstract)');
    expect(labels.some((l) => l.includes('`forward concrete` map'))).toBe(true);
    expect(r.calls.every((c) => c.exact)).toBe(true);
  });
});

describe('witness maps', () => {
  it('reports a wrong forward map as "forward map not extendable"', async () => {
    const text = BUDGET.replace(
      'wit(on(at(c(X),p)))   :- in(X), not must(X).',
      'nowit(on(at(c(X),p))) :- in(X), not must(X).',
    ).replace(
      'nowit(on(at(c(X),p))) :- item(X), not in(X).',
      'wit(on(at(c(X),p)))   :- item(X), not must(X), not in(X).',
    );
    const r = await run(project(text), 'all');
    // with a tight cap, turning on exactly the items that are out breaks the budget
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['forward-not-extendable']);
    const f = r.rows.find((x) => x.outcome === 'fail')!.failures[0]!;
    expect(f).toMatchObject({ kind: 'forward-not-extendable', level: 'concrete' });
    expect(f.input).toBeDefined();
    expect(f.derived!.some((a) => a.startsWith('wit(on('))).toBe(true);
    expect(r.summary.maps['forward concrete']!.failed).toBeGreaterThan(0);
    expect(r.summary.maps['forward abstract']!.failed).toBe(0);
  });

  it('reports a wrong backward map as "backward map not a solution"', async () => {
    const r = await run(
      project(
        BUDGET.replace(
          '    in(X) :- must(X).\n    in(X) :- st(c(X), state(p,on)).',
          '    in(X) :- st(c(X), state(p,on)).',
        ),
      ),
      'all',
    );
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['backward-not-solution']);
    const f = r.rows.find((x) => x.outcome === 'fail')!.failures[0]!;
    expect(f).toMatchObject({ kind: 'backward-not-solution', level: 'abstract' });
    expect(f.input!.some((a) => a.startsWith('child('))).toBe(true);
  });

  it('a map with several answer sets, or a name of no element, is an error on that row', async () => {
    const twice = await run(
      project(BUDGET.replace('wit(on(hub)).', '1 { wit(on(hub)); nowit(on(nothing)) } 1.')),
      'named',
    );
    // lint flags the choice (L06) before any run; the run reports it too
    expect(twice.rows[0]!.failures[0]).toMatchObject({ kind: 'error' });
    expect(twice.rows[0]!.failures[0]!.message).toContain('exactly one');
    const name = await run(project(BUDGET.replace('wit(on(hub)).', 'wit(on(hubb)).')), 'named');
    expect(name.status).toBe('error');
    expect(name.rows[0]!.failures[0]!.message).toContain('`hubb`');
    expect(name.rows[0]!.failures[0]!.message).toContain('names no element of the target instance');
  });

  it('supplies a target witness once per combination of names, and rep/2', () => {
    const p = project(EXAMPLE);
    const target = getBlock(p, 'col3', 'problem')!;
    const aliases = new Map([
      ['at(pal,t)', 'at(c(1),t)'],
      ['at(c(1),t)', 'at(c(1),t)'],
      ['at(v(1),t)', 'at(c(1),t)'],
      ['at(v(1),pos)', 'at(v(1),pos)'],
    ]);
    const all = aliasFacts(target, ['col(at(c(1),t),r)', 'col(at(v(1),pos),g)'], aliases, 100);
    expect(all.expanded).toBe(true);
    expect(all.count).toBe(4);
    expect(all.lines).toContain('wit(col(at(pal,t),r)).');
    expect(all.lines).toContain('wit(col(at(v(1),t),r)).');
    expect(all.lines.join(' ')).toContain('rep(at(pal,t),at(c(1),t)).');
    // above the limit only representative names are supplied
    const few = aliasFacts(target, ['col(at(c(1),t),r)', 'col(at(v(1),pos),g)'], aliases, 3);
    expect(few.expanded).toBe(false);
    expect(few.lines.filter((l) => l.startsWith('wit('))).toEqual([
      'wit(col(at(c(1),t),r)).',
      'wit(col(at(v(1),pos),g)).',
    ]);
    expect(few.lines.join(' ')).toContain('rep(at(pal,t),at(c(1),t)).');
  });

  it('tells the user to use rep/2 when the alias limit is reached', async () => {
    const r = await run(project(BUDGET), 'named', { aliasFacts: 0 });
    // every element of this target has one name, so the maps still pass
    expect(r.status).toBe('tested');
    expect(r.message).toContain('must use `rep/2`');
  });
});

describe('milestone 6 acceptance on the worked example', () => {
  // a smaller sample keeps these quick; the golden test runs all 2000 instances
  const SMALL = EXAMPLE.replace('sample 2000 seed 1.', 'sample 60 seed 1.');

  it('the test passes in mode both, and the four witness-map blocks pass', async () => {
    const r = await run(project(SMALL), 'small');
    expect(r.status).toBe('tested');
    expect(r.summary).toMatchObject({
      instances: 60,
      decided: 60,
      failures: 0,
      levels: ['concrete', 'abstract'],
    });
    for (const name of [
      'forward concrete',
      'forward abstract',
      'backward concrete',
      'backward abstract',
    ] as const) {
      expect(r.summary.maps[name]!.checked).toBeGreaterThan(0);
      expect(r.summary.maps[name]!.failed).toBe(0);
    }
    expect(r.rows[0]!.targetSize).toEqual({ elements: 27, facts: 75 });
  });

  it('deleting one edge of or2 yields a counterexample that saves as an instance', async () => {
    const p = project(SMALL.replace('edge(x,y). ', ''));
    const r = await run(p, 'small');
    expect(r.status).toBe('refuted');
    const bad = r.rows.find((x) => x.outcome === 'fail')!;
    expect(bad.failures[0]!.kind).toBe('backward-not-solution');
    const saved = saveInstance(p, 'small', 'sat3', bad.facts, 'small_counterexample');
    expect(saved.name).toBe('small_counterexample');
    const text = p.files[0]!.text;
    const withInstance =
      text.slice(0, saved.offset) + '\n\n' + saved.text + text.slice(saved.offset);
    // the saved instance is a permanent regression case
    const again = project(
      withInstance + '\ntest regress on sat3_to_col3 { instances from small_counterexample. }',
    );
    const rr = await run(again, 'regress');
    expect(rr.status).toBe('refuted');
    expect(rr.rows[0]!.name).toBe('small_counterexample');
    expect(rr.rows[0]!.facts).toEqual(bad.facts);
  });

  it('swapping tt and ff in the forward abstract map yields "forward map not extendable"', async () => {
    const swapped = SMALL.replace(
      'st(v(X), state(pos,tt)) :- true(X).',
      'st(v(X), state(pos,ff)) :- true(X).',
    ).replace(
      'st(v(X), state(pos,ff)) :- var(X), not true(X).',
      'st(v(X), state(pos,tt)) :- var(X), not true(X).',
    );
    const r = await run(project(swapped), 'small');
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['forward-not-extendable']);
    expect(r.rows[0]!.failures[0]).toMatchObject({
      kind: 'forward-not-extendable',
      level: 'abstract',
    });
    expect(r.message).toContain('forward map not extendable');
    expect(r.summary.maps['forward concrete']!.failed).toBe(0);
  });

  it('reports the test through checkProject, with its options and rows', async () => {
    const report = await checkProject(project(SMALL), pool, {
      only: 'small',
      concurrency: pool.size,
    });
    const o = report.objects[0]!;
    expect(o).toMatchObject({ name: 'small', kind: 'test', status: 'tested' });
    expect(o.test!.options).toMatchObject({ sample: { n: 60, seed: 1 }, mode: 'both' });
    expect(o.test!.rows).toHaveLength(60);
    expect(o.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(report.ok).toBe(true);
  });
});

describe('the reduction viewer', () => {
  const p = project(EXAMPLE);
  const red = getBlock(p, 'sat3_to_col3', 'reduction')!;

  it('gives both sides, the gadget instances as groups, and a witness on each side', async () => {
    const v = await reductionView(p, red, ONE_CLAUSE, pool);
    expect(v.status).toBe('ok');
    expect(v.source.answer).toBe('yes');
    expect(v.source.facts.map((f) => f.key)).toContain('lit(c(1),2,x(2),neg)');
    const t = v.target!;
    expect(t.answer).toBe('yes');
    expect(t.witness).toHaveLength(15); // one colour per target node
    expect(t.groups.map((g) => `${g.gadget} ${g.instance}`)).toEqual([
      'clause3 c(c(1))',
      'palette pal',
      'varg v(x(1))',
      'varg v(x(2))',
      'varg v(x(3))',
    ]);
    // each element belongs to exactly one group
    const all = t.groups.flatMap((g) => g.elements);
    expect(all).toHaveLength(15);
    expect(new Set(all).size).toBe(15);
    expect(t.groups.find((g) => g.instance === 'pal')!.elements).toEqual([
      'at(pal,base)',
      'at(pal,f)',
      'at(pal,t)',
    ]);
  });

  it('collapses a gadget instance to one node, keeping the links that cross its border', async () => {
    const t = (await reductionView(p, red, ONE_CLAUSE, pool, { solve: false })).target!;
    expect(t.answer).toBeUndefined();
    const { facts, standsFor } = collapseGroups(t.problem, t.facts, t.groups, new Set(['c(c(1))']));
    const keys = facts.map((f) => f.key);
    expect(keys.filter((k) => k === 'node(c(c(1)))')).toHaveLength(1);
    // nothing of the clause's inside is left
    expect(keys.some((k) => k.includes('at(c(c(1))'))).toBe(false);
    // its links to the palette remain, now from the collapsed node
    expect(keys).toContain('edge(c(c(1)),at(pal,f))');
    expect(standsFor.get('at(c(c(1)),at(o1,x))')).toBe('c(c(1))');
    expect(facts.length).toBeLessThan(t.facts.length);
    // nothing collapsed: the facts are returned as they are
    expect(collapseGroups(t.problem, t.facts, t.groups, new Set()).facts).toBe(t.facts);
    // a witness is painted only on what is still drawn
    const shown = overlayAtoms(
      t.problem,
      ['col(at(pal,t),r)', 'col(at(c(c(1)),at(o1,x)),g)'],
      standsFor,
    );
    expect(shown).toEqual(['col(at(pal,t),r)']);
  });

  it('resolves the element names of derived `wit` atoms for painting', async () => {
    const t = (await reductionView(p, red, ONE_CLAUSE, pool, { solve: false })).target!;
    const atoms = derivedOverlay(
      t.problem,
      ['wit(col(at(v(x(1)),t),r))', 'wit(col(at(v(x(2)),neg),g))', 'nowit(col(at(pal,f),r))'],
      t.aliases,
    );
    expect(atoms).toEqual(['col(at(pal,t),r)', 'col(at(c(c(1)),in(2)),g)']);
  });

  it('reads the facts of an instance block, and reports what cannot be expanded', async () => {
    const b = project(BUDGET);
    expect(await instanceFacts(b, 'too_many', pool)).toEqual([
      'cap(2)',
      'item(a)',
      'item(b)',
      'item(c)',
      'must(a)',
      'must(b)',
      'must(c)',
    ]);
    const r = getBlock(b, 'pick_to_cover', 'reduction')!;
    const v = await reductionView(b, r, await instanceFacts(b, 'too_many', pool), pool);
    expect(v.source.answer).toBe('no');
    expect(v.target!.answer).toBe('no');
    expect(v.target!.facts.map((f) => f.key)).toContain('budget(3)');
    const bad = await reductionView(b, r, ['item(a)', 'cap(1)', 'cap(2)'], pool);
    // two caps give two budgets: still one answer set, and a target that is decided
    expect(bad.status).toBe('ok');
  });
});
