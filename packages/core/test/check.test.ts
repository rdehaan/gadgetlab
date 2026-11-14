import { describe, expect, it } from 'vitest';
import { checkProject, dependencies, parseProject, relationTable } from '../src/index';
import { COL3, example, fakeEngine } from './helpers';

describe('checkProject', () => {
  it('runs core logic against an injected engine', async () => {
    const p = parseProject(COL3 + 'gadget g : col3 { ports { t. } facts { node(t). } }');
    const engine = fakeEngine({ models: [['state(t,tt)']] });
    const report = await checkProject(p, engine);
    expect(engine.seen).toHaveLength(1);
    expect(engine.seen[0]).toMatchObject({ models: 100_001, project: true, timeoutMs: 60_000 });
    expect(report.objects).toMatchObject([
      { name: 'g', kind: 'gadget', status: 'ok', relation: { rows: [['state(t,tt)']] } },
    ]);
    expect(report.ok).toBe(true);
  });

  it('reports a reduction as ok, and leaves tests out on request, without failing', async () => {
    const p = example('sat3_to_col3');
    const engine = fakeEngine({ models: [[]] });
    const report = await checkProject(p, engine, { only: 'sat3_to_col3' });
    expect(report.objects).toMatchObject([
      {
        name: 'sat3_to_col3',
        kind: 'reduction',
        status: 'ok',
        message: 'checked by its tests: small, tiny',
      },
    ]);
    const skipped = await checkProject(p, engine, { only: 'small', tests: false });
    expect(skipped.objects).toMatchObject([{ name: 'small', kind: 'test', status: 'not-checked' }]);
    expect(engine.seen).toHaveLength(0);
    expect(skipped.ok).toBe(true);
  });

  it('blocks gadgets with lint errors and fails', async () => {
    const p = parseProject(COL3 + 'gadget g : col3 { ports { t. } facts { node(t). edge(t). } }');
    const engine = fakeEngine({});
    const report = await checkProject(p, engine);
    expect(engine.seen).toHaveLength(0);
    expect(report.objects[0]).toMatchObject({ status: 'blocked' });
    expect(report.ok).toBe(false);
  });

  it('fails on clingo errors and Unknown results', async () => {
    const p = parseProject(COL3 + 'gadget g : col3 { ports { t. } facts { node(t). } }');
    const err = await checkProject(
      p,
      fakeEngine({ status: 'error', diagnostics: [{ severity: 'error', message: 'boom' }] }),
    );
    expect(err.ok).toBe(false);
    expect(err.diagnostics).toMatchObject([
      { severity: 'error', message: 'boom', block: 'g', source: 'clingo' },
    ]);
    const unk = await checkProject(p, fakeEngine({ status: 'unknown', exhausted: false }));
    expect(unk.objects[0]).toMatchObject({ status: 'unknown' });
    expect(unk.ok).toBe(false);
  });

  it('restricts the check to one block and its dependencies with `only`', async () => {
    const p = parseProject(
      COL3 +
        'gadget g : col3 { ports { t. } facts { node(t). } }\ngadget h : col3 { ports { t. } facts { edge(t). } }',
    );
    expect([...dependencies(p, 'g')]).toEqual(['g', 'col3']);
    const report = await checkProject(p, fakeEngine({ models: [[]] }), { only: 'g' });
    expect(report.objects.map((o) => o.name)).toEqual(['g']);
    expect(report.diagnostics).toEqual([]); // h's L05 error is out of scope
    expect(report.ok).toBe(true);
  });
});

describe('relationTable', () => {
  it('has one column per port, then other states, then summaries, with rows sorted by cells', () => {
    const t = relationTable({
      ports: ['out', 'a'],
      rows: [
        ['state(a,tt)', 'state(out,ff)', 'state(z,1)', 'summary(cost,2)'],
        ['state(a,ff)', 'state(a,tt)', 'summary(cost,1)'],
      ],
    });
    expect(t.columns).toEqual([
      { kind: 'state', key: 'out' },
      { kind: 'state', key: 'a' },
      { kind: 'state', key: 'z' },
      { kind: 'summary', key: 'cost' },
    ]);
    expect(t.cells).toEqual([
      [[], ['ff', 'tt'], [], ['1']],
      [['ff'], ['tt'], ['1'], ['2']],
    ]);
  });
});
