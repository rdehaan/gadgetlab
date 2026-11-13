// Interface relations of concrete gadgets (spec §2):
//   R_G = { M|iface : M ∈ AS(Π_frag ∪ F_G ∪ Ports_G ∪ Obs_G) }
// computed by one clingo call that enumerates all answer sets projected onto
// state/2 and summary/2.
import type { AspEngine } from '@gadgetlab/engine/api';
import { assembleGadget, mapDiagnostics, type AssembledProgram } from './assemble';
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
  const rowLimit = opts.rowLimit ?? DEFAULT_LIMITS.tableRows;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs;
  const program = assembleGadget(project, gadget);
  const started = performance.now();
  const r = await engine.solve(
    {
      program: program.text,
      consts: { ...program.consts, ...opts.params },
      models: rowLimit + 1,
      project: true,
      timeoutMs,
    },
    opts.signal,
  );
  const timeMs = performance.now() - started;
  const diagnostics = mapDiagnostics(program, r.diagnostics, gadget.name);
  const base = { diagnostics, program, timeMs, stats: r.stats };
  if (r.status === 'error')
    return { ...base, status: 'error', message: 'clingo reported an error' };
  if (r.status === 'unknown') {
    const message = opts.signal?.aborted ? 'cancelled' : `no result within ${timeoutMs / 1000} s`;
    return { ...base, status: 'unknown', message };
  }
  if (r.models.length > rowLimit) {
    return { ...base, status: 'unknown', message: `more than ${rowLimit} rows (the table limit)` };
  }
  if (!r.exhausted) return { ...base, status: 'unknown', message: 'enumeration did not complete' };
  return {
    ...base,
    status: 'ok',
    relation: { ports: gadget.ports.map((p) => p.key), rows: canonicalRows(r.models) },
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
