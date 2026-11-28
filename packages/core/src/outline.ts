// Editor support (spec §8, "Project tree", "Text editor", "Results panel"):
// the project outline, the block under the cursor, completions, and views of
// a relation table. These are pure functions of the project model, so the UI
// holds no semantics of its own.
import { kindOf } from './check';
import { BLOCK_KINDS, type Block, type Project, type SubBlock } from './model';
import type { RelationTable } from './relation';
import { RESERVED, SUB_BLOCKS, type BlockShape } from './schema';

export interface OutlineItem {
  name: string;
  /** As in object reports: `problem`, `gadget`, `composite`, `stub`, `property`, … */
  kind: string;
  file: string;
  start: number;
  end: number;
  readOnly: boolean;
  /** Properties and contracts of a gadget; tests of a reduction. */
  children: OutlineItem[];
}

export interface OutlineGroup {
  label: string;
  items: OutlineItem[];
}

function item(b: Block): OutlineItem {
  return {
    name: b.name,
    kind: kindOf(b),
    file: b.file.name,
    start: b.span.start,
    end: b.span.end,
    readOnly: b.readOnly,
    children: [],
  };
}

/**
 * The project tree: problems, instances, gadgets (with their properties and
 * contracts nested), implement statements, reductions and tests, each in
 * file order. Properties and contracts of an unknown gadget are listed on
 * their own, so that nothing disappears from the tree.
 */
export function outline(project: Project): OutlineGroup[] {
  const groups: Record<string, OutlineItem[]> = {
    Problems: [],
    Instances: [],
    Gadgets: [],
    Claims: [],
    Implementations: [],
    Reductions: [],
    Tests: [],
    Generators: [],
    Synthesis: [],
  };
  const gadgets = new Map<string, OutlineItem>();
  for (const b of project.blocks) {
    if ((b.kind === 'gadget' || b.kind === 'synthesis') && !gadgets.has(b.name)) {
      const it = item(b);
      gadgets.set(b.name, it);
      (b.kind === 'gadget' ? groups.Gadgets! : groups.Synthesis!).push(it);
    }
  }
  for (const b of project.blocks) {
    switch (b.kind) {
      case 'problem':
        groups.Problems!.push(item(b));
        break;
      case 'instance':
        groups.Instances!.push(item(b));
        break;
      case 'property':
      case 'contract': {
        const g = gadgets.get(b.gadget.name);
        (g ? g.children : groups.Claims!).push(item(b));
        break;
      }
      case 'implement':
        groups.Implementations!.push(item(b));
        break;
      case 'reduction':
        groups.Reductions!.push(item(b));
        break;
      case 'test':
        groups.Tests!.push(item(b));
        break;
      case 'generator':
        groups.Generators!.push(item(b));
        break;
      case 'gadget':
      case 'synthesis':
        break;
    }
  }
  return Object.entries(groups)
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => ({ label, items }));
}

/** The named block whose text contains `offset` in `file`. */
export function blockAt(project: Project, file: string, offset: number): Block | undefined {
  return project.blocks.find(
    (b) => b.file.name === file && b.span.start <= offset && offset <= b.span.end,
  );
}

/** The sub-block whose body contains `offset`. */
export function subBlockAt(b: Block, offset: number): SubBlock | undefined {
  return b.subs.find((s) => s.bodyStart <= offset && offset <= s.bodyStart + s.body.length);
}

export function blockShape(b: Block): BlockShape | undefined {
  if (b.kind === 'gadget') return b.variant === 'concrete' ? 'gadget' : b.variant;
  if (b.kind === 'implement') return undefined;
  return b.kind;
}

export interface Completion {
  label: string;
  /** keyword, sub-block, predicate, port, gadget, block, formula */
  type: string;
  detail?: string;
}

const FORMULA_WORDS = ['forall', 'exists', 'sat', 'forced', 'qsat', 'in'];
const BLOCK_HEADER_WORDS = [
  'composite',
  'stub',
  'on',
  'exact',
  'sound',
  'complete',
  'for',
  'by',
  'with',
];

/**
 * Completions at an offset of the root file (spec §8, "Text editor"):
 * block keywords at the top level; sub-block names inside a block; inside a
 * clingo body the predicates of the signature, reserved names, port names,
 * and gadget names; inside a property formula the formula keywords and ports.
 */
export function completions(project: Project, file: string, offset: number): Completion[] {
  const b = blockAt(project, file, offset);
  if (!b) {
    return [
      ...BLOCK_KINDS.filter((k) => k !== 'implement').map((k) => ({ label: k, type: 'keyword' })),
      { label: 'implement', type: 'keyword' },
      { label: 'include', type: 'keyword' },
    ];
  }
  const out: Completion[] = [];
  const seen = new Set<string>();
  const add = (c: Completion) => {
    if (!seen.has(c.label)) {
      seen.add(c.label);
      out.push(c);
    }
  };
  const gadgetNames = () => {
    for (const g of project.blocks)
      if (g.kind === 'gadget') add({ label: g.name, type: 'gadget', detail: kindOf(g) });
  };
  const sub = subBlockAt(b, offset);
  const problemName =
    b.kind === 'gadget' || b.kind === 'instance'
      ? b.problem.name
      : b.kind === 'property' || b.kind === 'contract'
        ? (() => {
            const g = project.byName.get(b.gadget.name);
            return g && g.kind === 'gadget' ? g.problem.name : undefined;
          })()
        : b.kind === 'problem'
          ? b.name
          : undefined;
  const problem = problemName ? project.byName.get(problemName) : undefined;
  const ports = () => {
    const g =
      b.kind === 'gadget'
        ? b
        : b.kind === 'property' || b.kind === 'contract'
          ? project.byName.get(b.gadget.name)
          : undefined;
    if (g && g.kind === 'gadget') for (const p of g.ports) add({ label: p.key, type: 'port' });
  };
  const signature = () => {
    if (problem && problem.kind === 'problem') {
      for (const d of problem.instanceSig)
        add({
          label: d.name,
          type: 'predicate',
          detail: `instance ${d.name}(${d.args.join(', ')})`,
        });
      for (const d of problem.witnessSig)
        add({
          label: d.name,
          type: 'predicate',
          detail: `witness ${d.name}(${d.args.join(', ')})`,
        });
      for (const [s, values] of problem.sorts)
        add({ label: s, type: 'predicate', detail: `sort, ${values.length} values` });
    }
  };
  if (!sub) {
    // between sub-blocks, or in a property's formula
    if (b.kind === 'property') {
      for (const w of FORMULA_WORDS) add({ label: w, type: 'formula' });
      ports();
      add({ label: 'state', type: 'predicate', detail: 'state(Port, Value)' });
      add({ label: 'summary', type: 'predicate', detail: 'summary(Key, Value)' });
      signature();
    }
    const shape = blockShape(b);
    if (shape)
      for (const s of SUB_BLOCKS[shape])
        add({ label: s.name, type: 'sub-block', detail: s.content });
    for (const w of BLOCK_HEADER_WORDS) add({ label: w, type: 'keyword' });
    if (b.kind === 'test')
      for (const o of ['limit', 'sample', 'seed', 'timeout', 'expect', 'mode', 'witnesses'])
        add({ label: o, type: 'keyword', detail: 'test option' });
    if (b.kind === 'gadget' && b.variant === 'composite') add({ label: 'mode', type: 'keyword' });
    return out;
  }
  signature();
  ports();
  for (const r of RESERVED)
    if (r.owners.length === 0 || r.owners.includes(sub.name))
      add({ label: r.name, type: 'predicate', detail: `${r.name}/${r.arity}: ${r.meaning}` });
  if (sub.name === 'parts' || sub.name === 'rules') gadgetNames();
  return out;
}

// ---------------------------------------------------------------------------
// Relation views (spec §8, "Results panel for a gadget")

/** A column's key in a view: `state:a`, `summary:cost`. */
export function columnKey(c: { kind: string; key: string }): string {
  return `${c.kind}:${c.key}`;
}

/** A cell as shown: its values joined by commas; empty when the atom is absent. */
export function cellText(values: string[]): string {
  return values.join(',');
}

export interface RelationViewOptions {
  /** Column keys to hide: the relation is projected onto the rest. */
  hidden?: ReadonlySet<string>;
  /** Keep rows whose cell in the column equals the given text. */
  filters?: ReadonlyMap<string, string>;
}

export interface RelationView {
  columns: { kind: string; key: string; id: string }[];
  /** Cell texts, one row per distinct projected state. */
  rows: string[][];
  /** For each row, the index in `table.cells` of the first full row it stands for. */
  sources: number[];
  /** Rows before projection and filtering. */
  total: number;
}

/**
 * Projects and filters a relation table. Filters apply before projection, so
 * a filter on a hidden column still restricts the rows. Duplicate rows that
 * projection creates are merged.
 */
export function relationView(table: RelationTable, opts: RelationViewOptions = {}): RelationView {
  const ids = table.columns.map(columnKey);
  const keep = ids.map((id) => !opts.hidden?.has(id));
  const filters = [...(opts.filters ?? new Map<string, string>())].map(
    ([id, v]) => [ids.indexOf(id), v] as const,
  );
  const rows: string[][] = [];
  const sources: number[] = [];
  const seen = new Set<string>();
  for (const [index, cells] of table.cells.entries()) {
    const texts = cells.map(cellText);
    if (filters.some(([k, v]) => k >= 0 && texts[k] !== v)) continue;
    const row = texts.filter((_, k) => keep[k]);
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
    sources.push(index);
  }
  return {
    columns: table.columns.map((c, k) => ({ ...c, id: ids[k]! })).filter((_, k) => keep[k]),
    rows,
    sources,
    total: table.cells.length,
  };
}

/** The interface atoms of one row of a relation table, such as `state(a,tt)`. */
export function tableRowAtoms(table: RelationTable, row: number): string[] {
  const cells = table.cells[row] ?? [];
  return table.columns.flatMap((c, k) => (cells[k] ?? []).map((v) => `${c.kind}(${c.key},${v})`));
}

export interface IoView {
  inputs: { kind: string; key: string; id: string }[];
  outputs: { kind: string; key: string; id: string }[];
  /** One group per input combination that occurs, with the achievable output cells per output column. */
  groups: { inputs: string[]; outputs: string[][] }[];
}

/**
 * The input and output view (spec §8): for each combination of input cells
 * that occurs, the set of achievable cells of every other visible column.
 */
export function ioView(
  table: RelationTable,
  inputIds: readonly string[],
  opts: RelationViewOptions = {},
): IoView {
  const v = relationView(table, opts);
  const inIdx = v.columns.flatMap((c, k) => (inputIds.includes(c.id) ? [k] : []));
  const outIdx = v.columns.flatMap((c, k) => (inputIds.includes(c.id) ? [] : [k]));
  const groups = new Map<string, { inputs: string[]; outputs: Set<string>[] }>();
  for (const row of v.rows) {
    const inputs = inIdx.map((k) => row[k]!);
    const key = JSON.stringify(inputs);
    let g = groups.get(key);
    if (!g) {
      g = { inputs, outputs: outIdx.map(() => new Set<string>()) };
      groups.set(key, g);
    }
    outIdx.forEach((k, j) => g.outputs[j]!.add(row[k]!));
  }
  return {
    inputs: inIdx.map((k) => v.columns[k]!),
    outputs: outIdx.map((k) => v.columns[k]!),
    // rows are already in table order, so groups appear in that order too
    groups: [...groups.values()].map((g) => ({
      inputs: g.inputs,
      outputs: g.outputs.map((s) => [...s]),
    })),
  };
}
