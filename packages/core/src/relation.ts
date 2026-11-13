// Interface relations of concrete gadgets (spec §2):
//   R_G = { M|iface : M ∈ AS(Π_frag ∪ F_G ∪ Ports_G ∪ Obs_G) }
// computed by one clingo call that enumerates all answer sets projected onto
// state/2 and summary/2.
import type { AspEngine, SolveRequest } from '@gadgetlab/engine/api';
import { assembleGadget, mapDiagnostics, type AssembledProgram } from './assemble';
import { canonicalJson } from './fingerprint';
import { DEFAULT_LIMITS } from './limits';
import type { Gadget, Project, ProjectDiagnostic } from './model';
import { compareTermLists, compareTerms, parseTerm, showTerm, type Term } from './term';

export interface Relation {
  /** The gadget's declared ports, in declaration order. */
  ports: string[];
  /** One entry per interface state: its atoms, canonical and sorted in clingo's term order. */
  rows: string[][];
}

export interface RelationResult {
  status: 'ok' | 'unknown' | 'error';
  relation?: Relation;
  /** Why the status is unknown or error. */
  message?: string;
  /** For status unknown: what stopped the enumeration. */
  reason?: 'row-limit' | 'timeout' | 'cancelled' | 'incomplete';
  diagnostics: ProjectDiagnostic[];
  program: AssembledProgram;
  timeMs: number;
  stats?: { groundMs: number; solveMs: number; atoms: number; rules: number };
}

export interface RelationOptions {
  rowLimit?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Parameter values overriding the gadget's defaults. */
  params?: Record<string, number>;
}

/** Parses, sorts and prints interface states. */
export function canonicalRows(models: string[][]): string[][] {
  const rows = models.map((m) => m.map(parseTerm).sort(compareTerms));
  rows.sort(compareTermLists);
  const out: string[][] = [];
  let prev: string | undefined;
  for (const r of rows) {
    const shown = r.map(showTerm);
    const key = shown.join(' ');
    if (key !== prev) out.push(shown);
    prev = key;
  }
  return out;
}

/** Computes the interface relation of a concrete gadget. */
export async function computeRelation(
  project: Project,
  gadget: Gadget,
  engine: AspEngine,
  opts: RelationOptions = {},
): Promise<RelationResult> {
  if (gadget.variant !== 'concrete') throw new Error(`\`${gadget.name}\` is not a concrete gadget`);
  return enumerateRelation(
    assembleGadget(project, gadget),
    gadget.ports.map((p) => p.key),
    gadget.name,
    engine,
    opts,
  );
}

/** The solve request that enumerates a relation program (all models, projected). */
export function relationRequest(
  program: AssembledProgram,
  opts: RelationOptions = {},
): SolveRequest {
  const rowLimit = opts.rowLimit ?? DEFAULT_LIMITS.tableRows;
  return {
    program: program.text,
    consts: { ...program.consts, ...opts.params },
    models: rowLimit + 1,
    project: true,
    timeoutMs: opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs,
  };
}

/**
 * Enumerates the projected answer sets of an assembled program as a relation:
 * one call with `--project` and all models (up to the row limit).
 */
export async function enumerateRelation(
  program: AssembledProgram,
  ports: string[],
  block: string,
  engine: AspEngine,
  opts: RelationOptions = {},
): Promise<RelationResult> {
  const rowLimit = opts.rowLimit ?? DEFAULT_LIMITS.tableRows;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs;
  const started = performance.now();
  const r = await engine.solve(relationRequest(program, opts), opts.signal);
  const timeMs = performance.now() - started;
  const diagnostics = mapDiagnostics(program, r.diagnostics, block);
  const base = { diagnostics, program, timeMs, stats: r.stats };
  if (r.status === 'error')
    return { ...base, status: 'error', message: 'clingo reported an error' };
  if (r.status === 'unknown') {
    const cancelled = opts.signal?.aborted === true;
    const message = cancelled ? 'cancelled' : `no result within ${timeoutMs / 1000} s`;
    return { ...base, status: 'unknown', message, reason: cancelled ? 'cancelled' : 'timeout' };
  }
  if (r.models.length > rowLimit) {
    return {
      ...base,
      status: 'unknown',
      message: `more than ${rowLimit} rows (the table limit)`,
      reason: 'row-limit',
    };
  }
  if (!r.exhausted)
    return {
      ...base,
      status: 'unknown',
      message: 'enumeration did not complete',
      reason: 'incomplete',
    };
  return { ...base, status: 'ok', relation: { ports, rows: canonicalRows(r.models) } };
}

/** Rows of two relations that differ: only in `r`, and only in `s`. */
export function diffRelations(r: Relation, s: Relation): { onlyR: string[][]; onlyS: string[][] } {
  const key = (row: string[]) => row.join(' ');
  const inR = new Set(r.rows.map(key));
  const inS = new Set(s.rows.map(key));
  return {
    onlyR: r.rows.filter((row) => !inS.has(key(row))),
    onlyS: s.rows.filter((row) => !inR.has(key(row))),
  };
}

export interface RelationColumn {
  kind: 'state' | 'summary';
  key: string;
}

export interface RelationTable {
  columns: RelationColumn[];
  /** One row per interface state; a cell lists its values, or is empty. */
  cells: string[][][];
}

/**
 * The relation as a table: one column per port and per summary (spec §8).
 * Ports come in declaration order, then any other state keys, then summaries.
 * Rows are sorted by their cells, column by column.
 */
export function relationTable(rel: Relation): RelationTable {
  const parsed = rel.rows.map((row) => row.map(parseTerm));
  const extraState: Term[] = [];
  const summaries: Term[] = [];
  const note = (list: Term[], t: Term) => {
    if (!list.some((x) => compareTerms(x, t) === 0)) list.push(t);
  };
  const portSet = new Set(rel.ports);
  for (const row of parsed) {
    for (const a of row) {
      if (a.t !== 'fun' || a.args.length !== 2) continue;
      if (a.name === 'state' && !portSet.has(showTerm(a.args[0]!))) note(extraState, a.args[0]!);
      if (a.name === 'summary') note(summaries, a.args[0]!);
    }
  }
  extraState.sort(compareTerms);
  summaries.sort(compareTerms);
  const columns: RelationColumn[] = [
    ...rel.ports.map((key) => ({ kind: 'state' as const, key })),
    ...extraState.map((t) => ({ kind: 'state' as const, key: showTerm(t) })),
    ...summaries.map((t) => ({ kind: 'summary' as const, key: showTerm(t) })),
  ];
  const index = new Map(columns.map((c, k) => [`${c.kind}:${c.key}`, k]));
  const rows = parsed.map((row) => {
    const cells: Term[][] = columns.map(() => []);
    for (const a of row) {
      if (a.t !== 'fun' || a.args.length !== 2) continue;
      const k = index.get(`${a.name}:${showTerm(a.args[0]!)}`);
      if (k !== undefined) cells[k]!.push(a.args[1]!);
    }
    for (const c of cells) c.sort(compareTerms);
    return cells;
  });
  rows.sort((x, y) => {
    for (let k = 0; k < x.length; k++) {
      const d = compareTermLists(x[k]!, y[k]!);
      if (d) return d;
    }
    return 0;
  });
  return { columns, cells: rows.map((r) => r.map((c) => c.map(showTerm))) };
}

/**
 * One solver call made by a check, with its outcome: what a check export
 * writes out, so that the call can be re-run with native clingo.
 */
export interface SolverCall {
  /** Short description, such as `relation` or `sat(state(a,tt))`. */
  label: string;
  program: AssembledProgram;
  request: SolveRequest;
  outcome:
    | { kind: 'relation'; rows: string[][] }
    | { kind: 'query'; satisfiable: boolean }
    | { kind: 'none'; status: 'unknown' | 'error' };
  /**
   * The command line repeats the request's own options (models, projection,
   * randomisation) instead of the two fixed forms. Set for the calls of tests.
   */
  exact?: boolean;
}

/** The solver call behind a relation result. */
export function relationCall(
  label: string,
  program: AssembledProgram,
  r: RelationResult,
  opts: RelationOptions = {},
): SolverCall {
  return {
    label,
    program,
    request: relationRequest(program, opts),
    outcome:
      r.status === 'ok'
        ? { kind: 'relation', rows: r.relation!.rows }
        : { kind: 'none', status: r.status },
  };
}

/**
 * Relations computed during one check run, by program text, constants and
 * limits: every property and contract of a gadget shares the gadget's table
 * (spec §4, step 1: "compute the interface relation once").
 */
export class RelationCache {
  private readonly map = new Map<string, Promise<RelationResult>>();

  get(
    program: AssembledProgram,
    ports: string[],
    block: string,
    engine: AspEngine,
    opts: RelationOptions = {},
  ): Promise<RelationResult> {
    const { program: text, ...rest } = relationRequest(program, opts);
    const key = canonicalJson({ text, rest, ports });
    let r = this.map.get(key);
    if (!r) {
      r = enumerateRelation(program, ports, block, engine, opts);
      this.map.set(key, r);
    }
    const shared = r;
    // a caller sharing a computation that someone else cancelled computes it afresh
    return shared.then((res) => {
      if (res.reason !== 'cancelled' || opts.signal?.aborted) return res;
      if (this.map.get(key) === shared) this.map.delete(key);
      return this.get(program, ports, block, engine, opts);
    });
  }
}
