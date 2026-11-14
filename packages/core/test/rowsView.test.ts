import { describe, expect, it } from 'vitest';
import { viewRows, type InstanceRow } from '../src/index';

const row = (index: number, over: Partial<InstanceRow> = {}): InstanceRow => ({
  index,
  facts: [`var(x(${index}))`],
  source: 'yes',
  concrete: 'yes',
  sourceSize: { elements: 1, facts: 1 + index },
  targetSize: { elements: 5, facts: 10 - index },
  outcome: 'pass',
  failures: [],
  mapChecks: 0,
  timeMs: index,
  ...over,
});

const rows: InstanceRow[] = [
  row(0),
  row(1, { source: 'no', concrete: 'no', facts: ['clause(c)', 'lit(c,1,x,neg)'] }),
  row(2, {
    outcome: 'fail',
    failures: [{ kind: 'no-to-yes', message: 'm' }],
    source: 'no',
    name: 'triangle',
  }),
  row(3, { outcome: 'unknown', source: 'unknown', targetSize: undefined }),
  row(4, { outcome: 'error', failures: [{ kind: 'error', message: 'm' }] }),
];
const ids = (r: InstanceRow[]) => r.map((x) => x.index);

describe('rows of a test', () => {
  it('puts failures first by default, each group in family order', () => {
    expect(ids(viewRows(rows))).toEqual([2, 4, 3, 0, 1]);
  });

  it('filters by outcome, by the source answer and by text', () => {
    expect(ids(viewRows(rows, { outcome: 'not-pass' }))).toEqual([2, 4, 3]);
    expect(ids(viewRows(rows, { outcome: 'pass' }))).toEqual([0, 1]);
    expect(ids(viewRows(rows, { source: 'no' }))).toEqual([2, 1]);
    expect(ids(viewRows(rows, { source: 'no', outcome: 'pass' }))).toEqual([1]);
    // a fact, a name, a failure label; every word must occur
    expect(ids(viewRows(rows, { text: 'LIT(c' }))).toEqual([1]);
    expect(ids(viewRows(rows, { text: 'triangle' }))).toEqual([2]);
    expect(ids(viewRows(rows, { text: 'mapped yes-instance' }))).toEqual([2]);
    expect(ids(viewRows(rows, { text: 'var nothing' }))).toEqual([]);
  });

  it('sorts by a column in either direction, undefined sizes last', () => {
    expect(ids(viewRows(rows, {}, { key: 'index', descending: true }))).toEqual([4, 3, 2, 1, 0]);
    expect(ids(viewRows(rows, {}, { key: 'targetSize' }))).toEqual([4, 2, 1, 0, 3]);
    expect(ids(viewRows(rows, {}, { key: 'targetSize', descending: true }))).toEqual([
      0, 1, 2, 4, 3,
    ]);
    expect(ids(viewRows(rows, {}, { key: 'source' }))).toEqual([0, 4, 1, 2, 3]);
    expect(ids(viewRows(rows, {}, { key: 'time', descending: true }))).toEqual([4, 3, 2, 1, 0]);
  });

  it('does not change its argument', () => {
    const before = ids(rows);
    viewRows(rows, {}, { key: 'time', descending: true });
    expect(ids(rows)).toEqual(before);
  });
});
