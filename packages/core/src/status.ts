// Check statuses (spec §2, "What each status means"), and the report
// statuses the checker adds around them.

/** The statuses of spec §2. */
export type CheckStatus =
  | 'verified' // holds, by exhaustive search, relative to the encoding and the solver
  | 'verified-assuming-stubs' // as above, trusting the contracts of unimplemented stubs (from milestone 5)
  | 'refuted' // a counterexample was found
  | 'tested' // no counterexample among the instances tried
  | 'stale' // an input changed since the last run
  | 'unknown'; // timeout or resource limit reached

/**
 * The status of an object in a check report: a check status, or one of
 * - `ok`: a gadget's relation was computed,
 * - `error`: clingo or the evaluator reported an error,
 * - `blocked`: not run because of errors in the object or what it depends on,
 * - `not-checked`: the check arrives in a later milestone, or the object has none.
 */
export type ObjectStatus = CheckStatus | 'ok' | 'error' | 'blocked' | 'not-checked';

/** How a status is written for people: `Verified`, `Refuted`, … */
export function statusLabel(s: ObjectStatus): string {
  switch (s) {
    case 'verified':
      return 'Verified';
    case 'verified-assuming-stubs':
      return 'Verified, assuming stubs';
    case 'refuted':
      return 'Refuted';
    case 'tested':
      return 'Tested';
    case 'stale':
      return 'Stale';
    case 'unknown':
      return 'Unknown';
    case 'ok':
      return 'ok';
    case 'error':
      return 'error';
    case 'blocked':
      return 'blocked';
    case 'not-checked':
      return 'not checked';
  }
}

const RANK: Record<string, number> = {
  refuted: 5,
  error: 4,
  unknown: 3,
  'not-checked': 2,
  'verified-assuming-stubs': 1,
  tested: 1,
  verified: 0,
};

/**
 * Combines the statuses of the bindings of a parameter sweep: a refutation is
 * definite and wins; then errors, then Unknown. Verified only if all are.
 */
export function combineStatuses<S extends ObjectStatus>(list: S[]): S {
  let best = list[0]!;
  for (const s of list) if ((RANK[s] ?? 0) > (RANK[best] ?? 0)) best = s;
  return best;
}

/** True if a status makes the checker fail (exit code 1). */
export function isFailure(s: ObjectStatus): boolean {
  return s === 'refuted' || s === 'unknown' || s === 'error' || s === 'blocked';
}

/**
 * A status with the number of instances behind it: `Tested (32 instances)`.
 * A bounded test is never shown as a bare tick or a bare word (spec §13).
 */
export function statusText(s: ObjectStatus, instances?: number): string {
  if (s !== 'tested' || instances === undefined) return statusLabel(s);
  return `Tested (${instances} instance${instances === 1 ? '' : 's'})`;
}
