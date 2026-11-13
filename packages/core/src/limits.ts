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
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  autoCheckBudgetMs: 2_000,
  explicitTimeoutMs: 60_000,
  testCallTimeoutMs: 10_000,
  tableRows: 100_000,
  propertyCalls: 5_000,
  quantifiedCalls: 20_000,
  aliasFacts: 200_000,
});
