// Milestone 7 acceptance on the quantified gallery example (spec §7, §12):
// for-all-exists 3-CNF to 2-colouring extension, tested in concrete mode with
// the quantified solver on both sides.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  checkProject,
  composeContext,
  exportCheck,
  generateInstances,
  getBlock,
  isQuantified,
  lint,
  loadProject,
  parseProject,
  runTest,
  testEnv,
  type Limits,
  type Project,
} from '../src/index';
import { examplesDir, exampleText } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

const root = `${fileURLToPath(examplesDir)}qcnf2_to_colext2.gdg`;

/** Loads the example, with its included library; `edit` changes the root file's text. */
async function load(edit: (text: string) => string = (t) => t): Promise<Project> {
  const p = await loadProject(root, async (path) => {
    const text = readFileSync(path, 'utf8');
    return path === root ? edit(text) : text;
  });
  expect(p.diagnostics).toEqual([]);
  return p;
}

const run = (p: Project, limits: Partial<Limits> = {}) =>
  runTest(getBlock(p, 'small', 'test')!, composeContext(p, pool, { limits }), {
    concurrency: pool.size,
  });

describe('qcnf2_to_colext2 (milestone 7 acceptance)', () => {
  it('passes its test in concrete mode, on yes- and no-instances', async () => {
    const r = await run(await load());
    expect(r.status, r.message).toBe('tested');
    expect(r.summary.levels).toEqual(['concrete']);
    expect(r.summary.instances).toBe(300);
    expect(r.summary.decided).toBe(300);
    expect(r.summary.failures).toBe(0);
    expect(r.summary.timeouts).toBe(0);
    // both directions are exercised
    expect(r.summary.source.yes).toBeGreaterThan(0);
    expect(r.summary.source.no).toBeGreaterThan(0);
    expect(r.summary.target).toEqual(r.summary.source);
    expect(r.rows.every((x) => x.abstract === undefined && x.concrete === x.source)).toBe(true);
    expect(r.message).not.toMatch(/not exercised/);
  });

  it('decides the source instances as a brute-force search over the universal variables does', async () => {
    const p = await load();
    const ctx = composeContext(p, pool);
    const env = testEnv(getBlock(p, 'small', 'test')!, ctx);
    const family = await generateInstances(env.test, env.source, env.opts, ctx);
    const r = await run(p);
    const SAT = `{ true(X) } :- evar(X).
      ok(C) :- lit(C,_,X,pos), true(X).
      ok(C) :- lit(C,_,X,neg), not true(X).
      :- clause(C), not ok(C).`;
    for (const k of [0, 1, 2, 50, 100, 150, 200, 250, 299]) {
      const facts = family.instances[k]!.facts;
      const avars = facts.filter((f) => f.startsWith('avar(')).map((f) => f.slice(5, -1));
      let all = true;
      for (let mask = 0; mask < 1 << avars.length; mask++) {
        const chosen = avars.filter((_, i) => mask & (1 << i)).map((a) => `true(${a}).`);
        const s = await pool.solve({
          program: `${facts.map((f) => `${f}.`).join(' ')} ${chosen.join(' ')} ${SAT}`,
          models: 1,
        });
        if (s.status !== 'sat') all = false;
      }
      expect(r.rows[k]!.source, `instance ${k + 1}`).toBe(all ? 'yes' : 'no');
    }
  });

  it('without the vertex u0 the reduction is wrong, and the test says so', async () => {
    // spec §7: without u0 the existential player chooses which colour means true
    const p = await load((text) =>
      text
        .split('\n')
        .filter((l) => !l.includes('u0'))
        .join('\n'),
    );
    const r = await run(p);
    expect(r.status).toBe('refuted');
    expect(Object.keys(r.summary.kinds)).toEqual(['no-to-yes']);
    expect(r.summary.target.no).toBe(0);
  });

  it('budget overruns yield Unknown', async () => {
    const p = await load();
    // no decision fits in one solver call
    const none = await run(p, { quantifiedCalls: 1 });
    expect(none.status).toBe('unknown');
    expect(none.summary.decided).toBe(0);
    expect(none.summary.timeouts).toBe(300);
    expect(none.message).toMatch(
      /300 instances undecided: more than 1 solver calls for a quantified decision/,
    );
    expect(none.rows[0]).toMatchObject({ outcome: 'unknown', source: 'unknown', overBudget: true });
    expect(none.rows[0]!.note).toMatch(/deciding the source instance: more than 1 solver calls/);
    // with a budget that only some decisions fit in, the status counts the decided instances only
    const some = await run(p, { quantifiedCalls: 5 });
    expect(some.summary.timeouts).toBeGreaterThan(0);
    expect(some.summary.decided).toBeGreaterThan(0);
    expect(some.summary.decided + some.summary.timeouts).toBe(300);
    expect(some.status).toBe('tested');
    expect(some.message).toMatch(/undecided: more than 5 solver calls/);
    expect(some.summary.failures).toBe(0);
  });

  it('reports the test through checkProject and exports the calls of one instance', async () => {
    const p = await load();
    const report = await checkProject(p, pool, { only: 'small', concurrency: pool.size });
    const o = report.objects.find((x) => x.name === 'small')!;
    expect(o.status).toBe('tested');
    expect(o.test!.options.mode).toBe('concrete');
    const { files } = await exportCheck(p, 'small', pool);
    const labels = files.map((f) => f.text.split('\n')[0]!);
    expect(labels.some((l) => l.includes('the source instance: block 1 (forall)'))).toBe(true);
    expect(labels.some((l) => l.includes('the target instance: the check'))).toBe(true);
    for (const f of files) expect(f.text).toMatch(/% expected: (SATISFIABLE|UNSATISFIABLE)/);
  });
});

describe('a quantified source with a plain target', () => {
  it('runs in mode both: only a quantified target is limited to concrete mode', async () => {
    // the worked example, with 3-SAT written as one exists block and a check
    const text = exampleText('sat3_to_col3')
      .replace(
        / {2}encoding \{\n {4}\{ true\(X\) \} :- var\(X\)\.\n([\s\S]*?)\n {2}\}\n\}/,
        '  exists { { true(X) } :- var(X). }\n  check {\n$1\n  }\n}',
      )
      .replace(/ {2}forward abstract \{[\s\S]*?\n {2}\}\n(?=\}\n\ntest)/, '')
      .replace('sample 2000 seed 1.', 'sample 40 seed 1.');
    const p = parseProject(text, 'q.gdg');
    expect([...p.diagnostics, ...lint(p)].filter((d) => d.severity === 'error')).toEqual([]);
    expect(isQuantified(getBlock(p, 'sat3', 'problem')!)).toBe(true);
    const r = await run(p);
    expect(r.status, r.message).toBe('tested');
    expect(r.summary.levels).toEqual(['concrete', 'abstract']);
    expect(r.summary.decided).toBe(40);
    expect(r.summary.maps).toEqual({});
    expect(r.rows.every((x) => x.source === x.concrete && x.concrete === x.abstract)).toBe(true);
  });
});
