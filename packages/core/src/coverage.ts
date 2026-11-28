// Coverage of a test (M19, FUTURE.md priority 7): which parts of a reduction
// the family of a test exercised.
//
// - Rules: every rule with a body in `rules` and in the witness-map blocks gets
//   a probe, `gl_fired(K) :- <its body>.`, in the program that grounds the
//   block. A rule whose probe never held on any instance never fired: the
//   family never needed it, so the test says nothing about it.
// - Relation rows: at the abstract level, the brave consequences of
//   `gl_used(G,R) :- gl_pick(I,R), gl_inst(I,G).` are the rows of each placed
//   gadget's relation that some solution of the image takes. A row that no
//   image ever took is untested by the family.
//
// Probes are tool-generated atoms (prefix `gl_`); they never change what a
// block derives, because nothing reads them.
import { statementsOf } from './lint';
import type { Block, SubBlock } from './model';
import type { Relation } from './relation';

/** One rule of a block that coverage watches. */
export interface Probe {
  /** Its number in the block, from 1. */
  k: number;
  /** The line of the rule's first character in its file. */
  line: number;
  /** The rule's text, on one line, shortened. */
  text: string;
}

/** The text of a statement with its comments blanked and its lines joined. */
function oneLine(text: string, masked: string): string {
  let out = '';
  let quoted = false;
  for (let k = 0; k < text.length; k++) {
    const m = masked[k]!;
    if (m === '"') quoted = !quoted;
    const c = text[k]!;
    if (c === '\n' || c === '\r' || c === '\t') out += ' ';
    else if (!quoted && m === ' ' && c !== ' ') out += ' ';
    else out += c;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Offset of the top-level `:-` of a masked statement, or -1. */
function ifOffset(m: string): number {
  let depth = 0;
  for (let k = 0; k < m.length; k++) {
    const c = m[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ':' && depth === 0 && m[k + 1] === '-') return k;
  }
  return -1;
}

const SHORT = 90;

/**
 * The probes of a sub-block: one per rule with a body (facts always fire, and
 * integrity constraints derive nothing). Returns the probes and the generated
 * lines that add them to the block's program.
 */
export function probesOf(sub: SubBlock): { probes: Probe[]; lines: string } {
  const probes: Probe[] = [];
  const lines: string[] = [];
  for (const st of statementsOf(sub)) {
    if (st.kind !== 'rule' || st.choice || st.disjunction) continue;
    const masked = sub.masked.slice(st.start, st.start + st.text.length);
    const at = ifOffset(masked);
    if (at < 0) continue;
    const body = oneLine(st.text.slice(at + 2), masked.slice(at + 2));
    if (!body) continue;
    const k = probes.length + 1;
    const text = oneLine(st.text, masked);
    probes.push({
      k,
      line: sub.file.position(sub.bodyStart + st.start).line,
      text: text.length > SHORT ? `${text.slice(0, SHORT - 1)}…` : text,
    });
    lines.push(`gl_fired(${k}) :- ${body}.`);
  }
  lines.push('#defined gl_fired/1. #show gl_fired/1.');
  return { probes, lines: lines.join('\n') };
}

/** The probe numbers among atoms, and the atoms without them. */
export function firedAtoms(atoms: string[]): { fired: number[]; rest: string[] } {
  const fired: number[] = [];
  const rest: string[] = [];
  for (const a of atoms) {
    const m = /^gl_fired\((\d+)\)$/.exec(a);
    if (m) fired.push(Number(m[1]));
    else rest.push(a);
  }
  return { fired, rest };
}

/** The lines that make the brave consequences of an abstract program name the rows it uses. */
export const ROWS_PROBE =
  'gl_used(G,R) :- gl_pick(I,R), gl_inst(I,G).\n#defined gl_used/2. #show gl_used/2.';

/** The coverage of one block's rules over a family. */
export interface RuleCoverage {
  /** `rules`, or the name of a witness-map block such as `forward concrete`. */
  block: string;
  /** Instances on which the block ran. */
  runs: number;
  /** Per rule with a body: on how many of those runs it fired. */
  rules: (Probe & { fired: number })[];
}

/** The coverage of one placed gadget's relation rows. */
export interface RowCoverage {
  gadget: string;
  /** Parameter values, when the gadget has parameters. */
  params?: Record<string, number>;
  /** Rows of the relation that stood in for it, and how many some image used. */
  rows: number;
  used: number;
  /** The rows no image used, as interface atoms. */
  unused: string[][];
}

export interface TestCoverage {
  rules: RuleCoverage[];
  /** Absent when the abstract level did not run. */
  rows?: RowCoverage[];
  /** Why rows were not covered, when they were not. */
  rowsNote?: string;
}

/** Collects coverage over the instances of one test run. */
export class CoverageCollector {
  private readonly blocks = new Map<string, { probes: Probe[]; runs: number; fired: number[] }>();
  private readonly tables = new Map<
    string,
    { gadget: string; params: Record<string, number>; relation: Relation; used: Set<number> }
  >();

  constructor(red: Block) {
    for (const sub of red.subs) {
      if (sub.name !== 'rules' && !/^(forward|backward) (concrete|abstract)$/.test(sub.name))
        continue;
      const { probes } = probesOf(sub);
      this.blocks.set(sub.name, { probes, runs: 0, fired: probes.map(() => 0) });
    }
  }

  /** One run of a block, with the probes that held. */
  ran(block: string, fired: number[]): void {
    const b = this.blocks.get(block);
    if (!b) return;
    b.runs++;
    for (const k of new Set(fired)) if (b.fired[k - 1] !== undefined) b.fired[k - 1]!++;
  }

  /** Rows of a placed gadget's relation that some solution of one image used. */
  used(gadget: string, params: Record<string, number>, relation: Relation, rows: number[]): void {
    const key = `${gadget}:${JSON.stringify(params)}`;
    let t = this.tables.get(key);
    if (!t) {
      t = { gadget, params, relation, used: new Set() };
      this.tables.set(key, t);
    }
    for (const r of rows) t.used.add(r);
  }

  /** Registers a placed gadget's relation, so that a gadget no image used is reported too. */
  placed(gadget: string, params: Record<string, number>, relation: Relation): void {
    this.used(gadget, params, relation, []);
  }

  /** True if every row of these relations was used already. */
  covers(tables: { gadget: string; params: Record<string, number> }[]): boolean {
    return tables.every((x) => {
      const t = this.tables.get(`${x.gadget}:${JSON.stringify(x.params)}`);
      return t !== undefined && t.used.size === t.relation.rows.length;
    });
  }

  result(abstractRan: boolean, rowsNote?: string): TestCoverage {
    const rules: RuleCoverage[] = [...this.blocks].map(([block, b]) => ({
      block,
      runs: b.runs,
      rules: b.probes.map((p, i) => ({ ...p, fired: b.fired[i]! })),
    }));
    const out: TestCoverage = { rules };
    if (abstractRan)
      out.rows = [...this.tables.values()]
        .map((t) => ({
          gadget: t.gadget,
          ...(Object.keys(t.params).length ? { params: t.params } : {}),
          rows: t.relation.rows.length,
          used: t.used.size,
          unused: t.relation.rows.filter((_, r) => !t.used.has(r + 1)),
        }))
        .sort((a, b) => a.gadget.localeCompare(b.gadget));
    else if (rowsNote) out.rowsNote = rowsNote;
    return out;
  }
}

/** Short words for a coverage, for a test's message; empty when everything was exercised. */
export function coverageGaps(c: TestCoverage): string[] {
  const out: string[] = [];
  const idle = c.rules.flatMap((b) =>
    b.runs > 0 ? b.rules.filter((r) => r.fired === 0).map((r) => `${b.block} line ${r.line}`) : [],
  );
  if (idle.length)
    out.push(
      `${idle.length === 1 ? 'a rule never fired' : `${idle.length} rules never fired`} (${idle.slice(0, 3).join(', ')}${idle.length > 3 ? ', …' : ''})`,
    );
  const rows = c.rows ?? [];
  const total = rows.reduce((n, r) => n + r.rows, 0);
  const unused = rows.reduce((n, r) => n + r.rows - r.used, 0);
  if (unused)
    out.push(
      `${unused} of ${total} gadget relation rows never used (${rows
        .filter((r) => r.used < r.rows)
        .slice(0, 3)
        .map((r) => `${r.gadget} ${r.used}/${r.rows}`)
        .join(', ')})`,
    );
  return out;
}
