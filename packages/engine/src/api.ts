// The engine interface of spec §9. `core` depends on this file only, never on
// clingo itself. This module has no runtime imports, so it is safe to import
// from any environment.

/**
 * A ground atom, as clingo prints it (for example `col(n1,r)` or
 * `state(in(1),tt)`). Parsing terms is core's job (spec §3, "Parsing needs").
 */
export type GroundAtom = string;

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  message: string;
  /** Position in the program text sent to the engine (1-based). Absent for global messages. */
  line?: number;
  col?: number;
  endLine?: number;
  /** Clingo's end column, as clingo reports it (exclusive). */
  endCol?: number;
}

export interface SolveRequest {
  program: string; // assembled clingo text
  consts?: Record<string, number>; // passed as -c name=value
  models?: number; // 0 = all
  project?: boolean; // --project on the #show atoms
  enumMode?: 'auto' | 'brave' | 'cautious';
  randomise?: { seed: number };
  timeoutMs?: number;
}

export interface SolveResult {
  status: 'sat' | 'unsat' | 'unknown' | 'error';
  /**
   * The models found. With enumMode brave or cautious this holds exactly one
   * entry, the final consequence set (empty when unsatisfiable).
   */
  models: GroundAtom[][];
  exhausted: boolean; // enumeration ran to completion
  diagnostics: Diagnostic[]; // mapped through the source map by core
  stats: { groundMs: number; solveMs: number; atoms: number; rules: number };
}

export interface AspEngine {
  solve(req: SolveRequest, signal?: AbortSignal): Promise<SolveResult>;
  readonly version: string; // package and clingo version
}
