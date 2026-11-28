// Write-ups (M18): results travel into papers as LaTeX.
//
// - `sceneTikz`: a gadget or instance as a TikZ picture, from its scene (the
//   view's shapes, links, attributes and ports) and positions (the `layout`
//   block, the canvas's automatic layout when the app passes it, or a circle);
//   a witness overlay adds fills, rings and bold links.
// - `relationTex`: a relation table as a `tabular`, one column per port and
//   summary, one row per interface state.
// - `lemmaSummaryTex`: what was checked, and how, for every property, contract,
//   implement statement, known answer and test of a report, in words that
//   cannot be read as more than they are: "checked exhaustively" for a finite
//   object, "tested on n instances" for a bounded test.
//
// The output uses only `tikz` (with the `shapes.geometric` library for
// diamonds, triangles and hexagons) and plain `tabular`; each piece says what
// it needs in a comment at its top.
import type { AspEngine } from '@gadgetlab/engine/api';
import type { CheckReport, ObjectReport } from './check';
import { groundFacts } from './ground';
import { getBlock, type Project } from './model';
import { relationTable } from './relation';
import { buildOverlay, buildScene, layoutOf } from './scene';
import { viewOf } from './view';
import type { RelationTable } from './relation';
import type { Overlay, Point, Scene } from './scene';
import { statusText } from './status';

/** Escapes text for LaTeX. */
export function texEscape(s: string): string {
  return s.replace(/[\\{}$&#^_%~]/g, (c) =>
    c === '\\'
      ? '\\textbackslash{}'
      : c === '^'
        ? '\\textasciicircum{}'
        : c === '~'
          ? '\\textasciitilde{}'
          : `\\${c}`,
  );
}

/** A name for an element as a TikZ node. */
const nodeName = (k: number) => `gl${k}`;

export interface TikzOptions {
  /** Positions to use where the scene has none (the canvas's automatic layout). */
  positions?: ReadonlyMap<string, Point>;
  /** Paint from a witness. */
  overlay?: Overlay;
  /** Pixels of the canvas per centimetre. Default 60. */
  scale?: number;
  /** A comment line at the top, such as what the figure shows. */
  title?: string;
}

const SHAPES: Record<string, string> = {
  circle: 'circle',
  square: 'rectangle',
  diamond: 'diamond',
  triangle: 'regular polygon, regular polygon sides=3',
  hexagon: 'regular polygon, regular polygon sides=6',
};

/** Fixed colour names for hex colours, defined before the picture. */
function colourName(hex: string, defs: Map<string, string>): string {
  const key = hex.toLowerCase().replace('#', '');
  const full =
    key.length === 3
      ? key
          .split('')
          .map((c) => c + c)
          .join('')
      : key;
  let name = defs.get(full);
  if (!name) {
    name = `glcolour${defs.size + 1}`;
    defs.set(full, name);
  }
  return name;
}

/** A scene as a TikZ picture. */
export function sceneTikz(scene: Scene, opts: TikzOptions = {}): string {
  const scale = opts.scale ?? 60;
  const ids = scene.elements.map((e) => e.id);
  const index = new Map(ids.map((id, k) => [id, k]));
  // positions: the scene's own, then the given ones, then a circle for the rest
  const placed = new Map<string, Point>();
  for (const e of scene.elements) {
    const p = e.pos ?? opts.positions?.get(e.id);
    if (p) placed.set(e.id, p);
  }
  const rest = ids.filter((id) => !placed.has(id));
  const r = Math.max(80, rest.length * 22);
  rest.forEach((id, k) => {
    const a = (2 * Math.PI * k) / Math.max(1, rest.length) - Math.PI / 2;
    placed.set(id, { x: 200 + r * Math.cos(a), y: 200 + r * Math.sin(a) });
  });
  const cm = (v: number) => (Math.round((v / scale) * 100) / 100).toString();
  const defs = new Map<string, string>();
  const body: string[] = [];
  for (const e of scene.elements) {
    const p = placed.get(e.id)!;
    const paint = opts.overlay?.vertices[e.id] ?? scene.paint.vertices[e.id];
    const style = ['gl vertex', SHAPES[e.shape] ?? 'circle'];
    if (e.port) style.push('gl port');
    if (paint?.fill) style.push(`fill=${colourName(paint.fill, defs)}!60`);
    if (paint?.ring) style.push('gl ring');
    if (paint?.bold) style.push('very thick');
    const attrs = [...e.attrs.map((a) => a.text), ...(paint?.labels ?? [])];
    const label = attrs.length ? `, label={[gl attr]below:${texEscape(attrs.join(', '))}}` : '';
    body.push(
      `  \\node[${style.join(', ')}${label}] (${nodeName(index.get(e.id)!)}) at (${cm(p.x)},${cm(-p.y)}) {${texEscape(e.id)}};`,
    );
  }
  const bold = new Set(
    (opts.overlay?.links ?? []).concat(scene.paint.links).map((l) => `${l.from}|${l.to}`),
  );
  const colourOf = new Map(
    (opts.overlay?.links ?? [])
      .concat(scene.paint.links)
      .filter((l) => l.colour)
      .map((l) => [`${l.from}|${l.to}`, l.colour!]),
  );
  for (const l of scene.links) {
    const a = index.get(l.from);
    const b = index.get(l.to);
    if (a === undefined || b === undefined) continue;
    const key = `${l.from}|${l.to}`;
    const back = `${l.to}|${l.from}`;
    const style = ['gl link'];
    if (l.directed) style.push('->');
    if (bold.has(key) || (!l.directed && bold.has(back))) style.push('very thick');
    const c = colourOf.get(key) ?? (!l.directed ? colourOf.get(back) : undefined);
    if (c) style.push(colourName(c, defs));
    const loop = l.from === l.to ? ' to[loop above] ' : ' -- ';
    const label = l.label ? ` node[gl attr, midway, above, sloped] {${texEscape(l.label)}}` : '';
    body.push(`  \\draw[${style.join(', ')}] (${nodeName(a)})${loop}${label}(${nodeName(b)});`);
  }
  scene.hypers.forEach((h, k) => {
    const members = h.members.map((m) => index.get(m)).filter((x): x is number => x !== undefined);
    if (!members.length) return;
    const pts = h.members.map((m) => placed.get(m)!).filter(Boolean);
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    body.push(
      `  \\node[gl hyper, label={[gl attr]above:${texEscape(h.label)}}] (glh${k}) at (${cm(cx)},${cm(-cy)}) {};`,
    );
    members.forEach((m, i) =>
      body.push(
        `  \\draw[gl link] (glh${k}) -- node[gl attr, midway] {${i + 1}} (${nodeName(m)});`,
      ),
    );
  });
  return [
    ...(opts.title ? [`% ${opts.title}`] : []),
    '% needs \\usepackage{tikz} and \\usetikzlibrary{shapes.geometric}; made by GadgetLab',
    ...[...defs].map(([hex, name]) => `\\definecolor{${name}}{HTML}{${hex.toUpperCase()}}`),
    '\\begin{tikzpicture}[',
    '  gl vertex/.style={draw, minimum size=6mm, inner sep=1pt, font=\\scriptsize},',
    '  gl port/.style={double, double distance=1pt},',
    '  gl ring/.style={line width=1.6pt},',
    '  gl link/.style={draw},',
    '  gl hyper/.style={draw, circle, fill=black, inner sep=1.2pt},',
    '  gl attr/.style={font=\\tiny},',
    ']',
    ...body,
    '\\end{tikzpicture}',
    '',
  ].join('\n');
}

/** A relation table as a LaTeX `tabular`. */
export function relationTex(table: RelationTable, opts: { caption?: string } = {}): string {
  const head = table.columns.map((c) =>
    c.kind === 'summary' ? `$\\Sigma$ ${texEscape(c.key)}` : texEscape(c.key),
  );
  const rows = table.cells.map((row) =>
    row.map((cell) => (cell.length ? texEscape(cell.join(', ')) : '--')),
  );
  return [
    ...(opts.caption ? [`% ${opts.caption}`] : []),
    `% ${table.cells.length} interface state${table.cells.length === 1 ? '' : 's'}; made by GadgetLab`,
    `\\begin{tabular}{${table.columns.map(() => 'l').join(' ')}}`,
    '\\hline',
    `${head.join(' & ')} \\\\`,
    '\\hline',
    ...rows.map((r) => `${r.join(' & ')} \\\\`),
    '\\hline',
    '\\end{tabular}',
    '',
  ].join('\n');
}

/** What a status of a report means, for a write-up. */
function meaning(o: ObjectReport): string {
  const n = o.test?.summary.decided;
  switch (o.status) {
    case 'verified':
      return o.kind === 'instance'
        ? 'the encoding gives the stated answer'
        : 'holds; checked exhaustively for this finite object, relative to the encoding and the solver';
    case 'verified-assuming-stubs':
      return 'holds, checked exhaustively, assuming the contracts of unimplemented stubs';
    case 'tested':
      return `tested on ${n ?? 0} instance${n === 1 ? '' : 's'} with no counterexample (bounded evidence, not a proof)`;
    case 'refuted':
      return 'refuted: a counterexample was found';
    case 'unknown':
      return 'not decided: a limit was reached';
    case 'error':
      return 'not decided: the check reported an error';
    default:
      return statusText(o.status, n);
  }
}

const KINDS: Record<string, string> = {
  property: 'Property',
  contract: 'Contract',
  implement: 'Implementation',
  test: 'Test',
  instance: 'Known answer',
  composite: 'Refinement',
};

/**
 * The summary of checked lemmas: one item per property, contract,
 * implementation, composite, known answer and test of a report, with what its
 * status means. Objects that were not checked are left out, and the summary
 * says how many.
 */
export function lemmaSummaryTex(
  objects: ObjectReport[],
  opts: { title?: string; formulas?: ReadonlyMap<string, string> } = {},
): string {
  const items: string[] = [];
  let skipped = 0;
  for (const o of objects) {
    const kind = KINDS[o.kind];
    if (!kind) continue;
    if (o.status === 'not-checked' || o.status === 'blocked' || o.status === 'stale') {
      skipped++;
      continue;
    }
    if (o.kind === 'composite' && !o.refinement && o.status !== 'verified') continue;
    const formula = opts.formulas?.get(o.name);
    const what =
      o.kind === 'composite'
        ? 'its abstract and concrete relations agree'
        : o.kind === 'contract' && o.contract
          ? `the relation ${o.contract.mode === 'exact' ? 'equals' : o.contract.mode === 'sound' ? 'is contained in' : 'contains'} the contract`
          : '';
    items.push(
      `  \\item \\textbf{${texEscape(o.name)}} (${kind.toLowerCase()})${what ? `: ${texEscape(what)}` : ''}${formula ? ` \\texttt{${texEscape(formula)}}` : ''}. ${texEscape(capital(meaning(o)))}.`,
    );
  }
  return [
    `% ${opts.title ?? 'what GadgetLab checked'}; made by GadgetLab; formulas in \\texttt need \\usepackage[T1]{fontenc}`,
    '\\begin{itemize}',
    ...(items.length ? items : ['  \\item Nothing was checked.']),
    '\\end{itemize}',
    ...(skipped
      ? [`% ${skipped} object${skipped === 1 ? ' was' : 's were'} not checked and are left out`]
      : []),
    '',
  ].join('\n');
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The formulas of a project's properties, one line each, for the summary. */
export function propertyFormulas(
  blocks: { kind: string; name: string; formula?: { text: string } }[],
) {
  return new Map(
    blocks
      .filter((b) => b.kind === 'property' && b.formula)
      .map((b) => [b.name, b.formula!.text.replace(/\s+/g, ' ').trim()]),
  );
}

export interface TexFile {
  /** A file name such as `or2.tex`. */
  file: string;
  text: string;
}

/**
 * The LaTeX files of a project's write-up: for every concrete gadget and
 * instance of the project's own file (or the named blocks), a figure, and for gadgets with a computed
 * relation its table; for composites and stubs the table alone; `summary.tex`
 * with the lemmas the report checked; and `writeup.tex`, a document that
 * inputs them all, to compile as it is or to copy from.
 */
export async function projectTex(
  project: Project,
  report: CheckReport,
  engine: AspEngine,
  opts: {
    names?: string[];
    /** Positions per block, such as the canvas's automatic layout. */
    positions?: ReadonlyMap<string, ReadonlyMap<string, Point>>;
    /** Witness atoms to paint, per block. */
    witnesses?: ReadonlyMap<string, string[]>;
    signal?: AbortSignal;
  } = {},
): Promise<TexFile[]> {
  const files: TexFile[] = [];
  const parts: string[] = [];
  const byName = new Map(report.objects.map((o) => [o.name, o]));
  const chosen = project.blocks.filter(
    (b) =>
      (b.kind === 'gadget' || b.kind === 'instance') &&
      (opts.names ? opts.names.includes(b.name) : b.file === project.files[0]),
  );
  for (const b of chosen) {
    if (b.kind !== 'gadget' && b.kind !== 'instance') continue;
    const problem = getBlock(project, b.problem.name, 'problem');
    if (!problem) continue;
    const out: string[] = [];
    if (b.kind === 'instance' || b.variant === 'concrete') {
      const g = await groundFacts(project, b, engine, opts.signal ? { signal: opts.signal } : {});
      if (g.status === 'ok') {
        const ports = b.kind === 'gadget' ? b.ports.map((p) => p.key) : [];
        const scene = buildScene(problem, viewOf(problem), g.facts, ports, layoutOf(b));
        const positions = opts.positions?.get(b.name);
        const witness = opts.witnesses?.get(b.name);
        out.push(
          sceneTikz(scene, {
            title: `${b.kind} ${b.name}${witness ? ', with a witness painted' : ''}`,
            ...(positions ? { positions } : {}),
            ...(witness ? { overlay: buildOverlay(viewOf(problem), witness) } : {}),
          }),
        );
      }
    }
    const rel = byName.get(b.name)?.relation;
    if (rel) out.push(relationTex(relationTable(rel), { caption: `the relation of ${b.name}` }));
    if (!out.length) continue;
    const file = `${b.name.replace(/[^A-Za-z0-9_-]/g, '_')}.tex`;
    files.push({ file, text: out.join('\n\\medskip\n\n') });
    parts.push(`\\section*{${texEscape(b.name)}}\n\\input{${file}}`);
  }
  files.push({
    file: 'summary.tex',
    text: lemmaSummaryTex(report.objects, { formulas: propertyFormulas(project.blocks) }),
  });
  files.push({
    file: 'writeup.tex',
    text: [
      '% made by GadgetLab: a document that inputs the figures, tables and summary',
      '\\documentclass{article}',
      '\\usepackage[T1]{fontenc}',
      '\\usepackage{tikz}',
      '\\usetikzlibrary{shapes.geometric}',
      '\\begin{document}',
      ...parts,
      '\\section*{What was checked}',
      '\\input{summary.tex}',
      '\\end{document}',
      '',
    ].join('\n'),
  });
  return files;
}
