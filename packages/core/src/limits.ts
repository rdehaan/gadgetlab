// The default limits of spec §9. All limits are user settings; these are the
// shipped defaults, confirmed by the overhead measurements of milestone 0.
export interface Limits {
  /** Time budget for automatic checks after an edit, active tab (ms). */
  autoCheckBudgetMs: number;
  /** Timeout for an explicitly started check (ms). */
  explicitTimeoutMs: number;
  /** Timeout per solver call inside a test (ms). */
  testCallTimeoutMs: number;
  /** Rows in a cached relation table. */
  tableRows: number;
  /** Solver calls per property. */
  propertyCalls: number;
  /** Solver calls per quantified decision. */
  quantifiedCalls: number;
  /** Facts from alias expansion in a backward map. */
  aliasFacts: number;
  /** Solver calls per synthesis (M17). */
  synthesisCalls: number;
  /** Candidates guessed per synthesis (M17). */
  synthesisIterations: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  autoCheckBudgetMs: 2_000,
  explicitTimeoutMs: 60_000,
  testCallTimeoutMs: 10_000,
  tableRows: 100_000,
  propertyCalls: 5_000,
  quantifiedCalls: 20_000,
  aliasFacts: 200_000,
  synthesisCalls: 50_000,
  synthesisIterations: 5_000,
});

/** What each limit bounds, its unit, and what reaching it does: for Settings and the docs. */
export const LIMIT_DOCS: Record<keyof Limits, { label: string; unit: string; onReach: string }> = {
  autoCheckBudgetMs: {
    label: 'Time budget for automatic checks after an edit, active tab',
    unit: 'ms',
    onReach: 'the check stops and stays Stale until it is run explicitly',
  },
  explicitTimeoutMs: {
    label: 'Timeout for an explicitly started check',
    unit: 'ms',
    onReach: 'Unknown',
  },
  testCallTimeoutMs: {
    label: 'Timeout per solver call inside a test',
    unit: 'ms',
    onReach: 'Unknown for that instance; the test option `timeout` overrides it',
  },
  tableRows: {
    label: 'Rows in a cached relation table',
    unit: 'rows',
    onReach: 'a relation is Unknown; property queries fall back to solver calls',
  },
  propertyCalls: { label: 'Solver calls per property', unit: 'calls', onReach: 'Unknown' },
  quantifiedCalls: {
    label: 'Solver calls per quantified decision',
    unit: 'calls',
    onReach: 'Unknown for that instance or `qsat` query',
  },
  synthesisCalls: { label: 'Solver calls per synthesis', unit: 'calls', onReach: 'Unknown' },
  synthesisIterations: {
    label: 'Candidates guessed per synthesis',
    unit: 'candidates',
    onReach: 'Unknown',
  },
  aliasFacts: {
    label: 'Facts from alias expansion in a backward map',
    unit: 'facts',
    onReach: 'only representative names are supplied, and the map must use `rep/2`',
  },
};
