// The grid view (M16): a renderer for problems on a grid, such as grid
// tiling, chosen by a view line
//
//   grid coord(C, I, J).
//
// naming a predicate that puts the element C in row I and column J. Every
// other predicate whose first argument is the cell is shown inside it: the
// instance's facts as entries (for grid tiling, the allowed pairs), and the
// witness's atoms marked (the pairs picked), matched to an entry with the
// same remaining arguments.
import type { Problem } from './model';
import { parseTerm, showTerm, type Term } from './term';

export interface GridSpec {
  pred: string;
  /** Argument positions of the cell, the row and the column. */
  cell: number;
  row: number;
  col: number;
}

/** The spec of a `grid` line, or why it does not fit the signature. */
export function gridSpecOf(
  problem: Problem,
  atom: { name: string; vars: string[] },
): GridSpec | string {
  const d = problem.instanceSig.find(
    (x) => x.name === atom.name && x.args.length === atom.vars.length,
  );
  if (!d) return `\`${atom.name}/${atom.vars.length}\` is not in the instance signature`;
  const cell = d.args.indexOf('elem');
  const ints = d.args.flatMap((a, k) => (a === 'int' ? [k] : []));
  if (d.args.length !== 3 || cell < 0 || ints.length !== 2)
    return 'a grid line names a predicate with one `elem` argument (the cell) and two `int` arguments (row and column)';
  return { pred: d.name, cell, row: ints[0]!, col: ints[1]! };
}

export interface GridEntry {
  pred: string;
  /** The arguments after the cell, as text: `1:2`. */
  text: string;
  /** A witness atom with these arguments holds. */
  marked: boolean;
  /** True for an entry that only the witness has. */
  witnessOnly: boolean;
}

export interface GridCell {
  name: string;
  row: number;
  col: number;
  entries: GridEntry[];
}

export interface GridScene {
  rows: number[];
  cols: number[];
  cells: GridCell[];
  painted: boolean;
}

const fun = (t: Term) => (t.t === 'fun' ? t : undefined);

/** The grid drawn from ground instance facts and an optional witness. */
export function gridScene(
  problem: Problem,
  spec: GridSpec,
  facts: string[],
  witness?: string[],
): GridScene {
  const terms = facts.map(parseTerm).flatMap((t) => (fun(t) ? [fun(t)!] : []));
  const wterms = (witness ?? []).map(parseTerm).flatMap((t) => (fun(t) ? [fun(t)!] : []));
  const cells = new Map<string, GridCell>();
  for (const t of terms) {
    if (t.name !== spec.pred || t.args.length !== 3) continue;
    const r = t.args[spec.row]!;
    const c = t.args[spec.col]!;
    if (r.t !== 'num' || c.t !== 'num') continue;
    const name = showTerm(t.args[spec.cell]!);
    cells.set(name, { name, row: r.v, col: c.v, entries: [] });
  }
  const isWitness = (name: string, arity: number) =>
    problem.witnessSig.some((d) => d.name === name && d.args.length === arity);
  const rest = (t: Extract<Term, { t: 'fun' }>) =>
    t.args
      .slice(1)
      .map((a) => showTerm(a))
      .join(':');
  const marks = new Map<string, Set<string>>();
  for (const w of wterms) {
    if (w.args.length < 2) continue;
    const cell = showTerm(w.args[0]!);
    if (!marks.has(cell)) marks.set(cell, new Set());
    marks.get(cell)!.add(rest(w));
  }
  for (const t of terms) {
    if (t.name === spec.pred || t.args.length < 2 || isWitness(t.name, t.args.length)) continue;
    const cell = cells.get(showTerm(t.args[0]!));
    if (!cell) continue;
    const text = rest(t);
    cell.entries.push({
      pred: t.name,
      text,
      marked: marks.get(cell.name)?.has(text) ?? false,
      witnessOnly: false,
    });
  }
  // witness atoms with no matching entry are shown on their own
  for (const w of wterms) {
    if (w.args.length < 2) continue;
    const cell = cells.get(showTerm(w.args[0]!));
    if (!cell) continue;
    const text = rest(w);
    if (!cell.entries.some((e) => e.text === text))
      cell.entries.push({ pred: w.name, text, marked: true, witnessOnly: true });
  }
  for (const c of cells.values())
    c.entries.sort((a, b) => a.text.localeCompare(b.text, undefined, { numeric: true }));
  const all = [...cells.values()];
  return {
    rows: [...new Set(all.map((c) => c.row))].sort((a, b) => a - b),
    cols: [...new Set(all.map((c) => c.col))].sort((a, b) => a - b),
    cells: all,
    painted: witness !== undefined && witness.length > 0,
  };
}
