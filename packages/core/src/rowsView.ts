// Filtering and ordering of a test's instance rows, for the results table
// (spec §6, "Results"). The default order puts failures first.
import { failureLabel, type InstanceRow } from './testrun';

export interface RowFilter {
  /** Which outcomes to keep; `not-pass` is everything but `pass`. Default `all`. */
  outcome?: 'all' | 'not-pass' | InstanceRow['outcome'];
  /** Keep only rows whose source has this answer. Default `all`. */
  source?: 'all' | InstanceRow['source'];
  /**
   * Words that must all occur in the row: in a fact of the source instance,
   * in its name, or in the label of one of its failures. Case is ignored.
   */
  text?: string;
}

export type RowSortKey = 'outcome' | 'index' | 'source' | 'sourceSize' | 'targetSize' | 'time';

export interface RowSort {
  key: RowSortKey;
  descending?: boolean;
}

/** The default order: failures, errors, undecided rows, then passes; each in family order. */
export const DEFAULT_ROW_SORT: RowSort = { key: 'outcome' };

const OUTCOME_RANK: Record<InstanceRow['outcome'], number> = {
  fail: 0,
  error: 1,
  unknown: 2,
  pass: 3,
};
const ANSWER_RANK: Record<InstanceRow['source'], number> = { yes: 0, no: 1, unknown: 2 };

function sortValue(r: InstanceRow, key: RowSortKey): number {
  switch (key) {
    case 'outcome':
      return OUTCOME_RANK[r.outcome];
    case 'index':
      return r.index;
    case 'source':
      return ANSWER_RANK[r.source];
    case 'sourceSize':
      return r.sourceSize.facts;
    case 'targetSize':
      // rows without an expansion go last in either direction
      return r.targetSize?.facts ?? Number.NaN;
    case 'time':
      return r.timeMs;
  }
}

function matches(r: InstanceRow, f: RowFilter): boolean {
  const outcome = f.outcome ?? 'all';
  if (outcome === 'not-pass' ? r.outcome === 'pass' : outcome !== 'all' && r.outcome !== outcome)
    return false;
  if (f.source && f.source !== 'all' && r.source !== f.source) return false;
  const words = (f.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [r.name ?? '', ...r.facts, ...r.failures.map((x) => failureLabel(x.kind))].map((x) =>
    x.toLowerCase(),
  );
  return words.every((w) => hay.some((h) => h.includes(w)));
}

/** The rows a filter keeps, in the given order; ties keep the family order. */
export function viewRows(
  rows: readonly InstanceRow[],
  filter: RowFilter = {},
  sort: RowSort = DEFAULT_ROW_SORT,
): InstanceRow[] {
  const sign = sort.descending ? -1 : 1;
  return rows
    .filter((r) => matches(r, filter))
    .sort((a, b) => {
      const x = sortValue(a, sort.key);
      const y = sortValue(b, sort.key);
      if (Number.isNaN(x) !== Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1;
      return (Number.isNaN(x) ? 0 : sign * (x - y)) || a.index - b.index;
    });
}
