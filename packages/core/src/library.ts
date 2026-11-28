// The standard library (M15): what the library browser shows of a library
// file, and the edit that adds `include "std:<name>".` to a project. The texts
// themselves are bundled by each host (the app by Vite, the CLI from disk);
// core only reads them.
import type { TextChange } from './edits';
import type { Gadget, Problem } from './model';
import { parseProject } from './project';
import { isStdInclude, STD_PREFIX } from './project';

/** The areas of the library browser, and the problems in each, in display order. */
export const LIBRARY_AREAS: { area: string; problems: string[] }[] = [
  { area: 'SAT and CSP', problems: ['cnf', 'sat3', 'nae3', 'oneinthree3', 'qcnf2', 'col3'] },
  { area: 'Graphs', problems: ['indset', 'vc', 'clique', 'domset', 'hamcycle'] },
  { area: 'Parameterised', problems: ['mcclique', 'gridtiling'] },
  { area: 'Numbers and sets', problems: ['subsetsum', 'partition', 'x3c'] },
  {
    area: 'Instance generators',
    problems: [
      'gen_3cnf',
      'gen_3cnf_planted',
      'gen_cnf',
      'gen_graph',
      'gen_graph_k',
      'gen_digraph',
      'gen_subsetsum',
      'gen_partition',
      'gen_x3c',
    ],
  },
];

export interface LibraryEntry {
  /** The include target, such as `std:sat3`. */
  target: string;
  name: string;
  area: string;
  /** The comment at the top of the file, joined into one paragraph. */
  summary: string;
  /** `node(elem). edge(elem, elem).` and the witness, as written. */
  instance: string;
  witness: string;
  /** Problem-level features: `reference`, `fragment`, `observe`, `quantified`. */
  features: string[];
  /** The first known-answer instance: its facts' text and its known answer. */
  example?: { name: string; facts: string; answer: string };
  knownAnswers: number;
  gadgets: { name: string; variant: Gadget['variant']; ports: string[] }[];
  properties: string[];
  tests: string[];
  /** M21: for a generator file, the line a test uses it with, and its constants. */
  generator?: { usage: string; consts: { name: string; value: number }[] };
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const areaOf = (name: string) =>
  LIBRARY_AREAS.find((a) => a.problems.includes(name))?.area ?? 'Other';

/** What the library browser shows of one library file. */
export function libraryEntry(target: string, text: string): LibraryEntry {
  const name = target.slice(STD_PREFIX.length);
  const project = parseProject(text, target);
  const problem = project.blocks.find((b): b is Problem => b.kind === 'problem' && b.name === name);
  const lines = text.split('\n');
  const summary: string[] = [];
  for (const line of lines.slice(1)) {
    if (line.trim() === '' && summary.length === 0) continue;
    const m = /^%\s?(.*)$/.exec(line);
    if (!m) break;
    summary.push(m[1]!.trim());
  }
  const sig = (decls: Problem['instanceSig']) =>
    decls.map((d) => `${d.name}(${d.args.join(', ')}).`).join(' ');
  const instances = project.blocks.filter((b) => b.kind === 'instance');
  const first = instances.find((b) => b.kind === 'instance' && b.expect);
  const facts = first?.subs
    .find((s) => s.name === 'facts')
    ?.body.trim()
    .replace(/\s+/g, ' ');
  const answer =
    first?.kind === 'instance' && first.expect
      ? [
          first.expect.answer ? `${first.expect.answer}` : '',
          first.expect.count !== undefined ? `${first.expect.count} solutions` : '',
        ]
          .filter(Boolean)
          .join(', ')
      : '';
  return {
    target,
    name,
    area: areaOf(name),
    summary: capitalise(
      summary
        .join(' ')
        .replace(/^std:\S+\s+[—-]\s+/, '')
        .trim(),
    ),
    instance: problem ? sig(problem.instanceSig) : '',
    witness: problem ? sig(problem.witnessSig) : '',
    features: problem
      ? [
          ...['reference', 'fragment', 'observe'].filter((s) =>
            problem.subs.some((x) => x.name === s),
          ),
          ...(problem.subs.some((x) => x.name === 'exists' || x.name === 'forall')
            ? ['quantified']
            : []),
        ]
      : [],
    ...(first && facts !== undefined
      ? { example: { name: first.name, facts: facts || '(no facts)', answer } }
      : {}),
    knownAnswers: instances.filter((b) => b.kind === 'instance' && b.expect).length,
    gadgets: project.blocks
      .filter((b): b is Gadget => b.kind === 'gadget')
      .map((g) => ({ name: g.name, variant: g.variant, ports: g.ports.map((p) => p.key) })),
    properties: project.blocks.filter((b) => b.kind === 'property').map((b) => b.name),
    tests: project.blocks.filter((b) => b.kind === 'test').map((b) => b.name),
    ...generatorOf(project, target, name),
  };
}

/** For a generator file (M21): the line a test uses it with, its defaults filled in. */
function generatorOf(
  project: ReturnType<typeof parseProject>,
  target: string,
  name: string,
): Pick<LibraryEntry, 'generator'> {
  const g = project.blocks.find((b) => b.kind === 'generator' && b.name === name);
  if (!g) return {};
  const sub = g.subs.find((x) => x.name === 'instances');
  const consts = [
    ...(sub?.masked ?? '').matchAll(/#const\s+([a-z][A-Za-z0-9_]*)\s*=\s*(-?\d+)\s*\./g),
  ].map((m) => ({ name: m[1]!, value: Number(m[2]) }));
  const withPart = consts.length
    ? ` with ${consts.map((c) => `${c.name} = ${c.value}`).join(', ')}`
    : '';
  return { generator: { usage: `instances from ${target}${withPart}.`, consts } };
}

/** Library entries in the browser's order: by area, then as listed there. */
export function libraryEntries(files: ReadonlyMap<string, string>): LibraryEntry[] {
  const order = LIBRARY_AREAS.flatMap((a) => a.problems);
  const rank = (n: string) => {
    const k = order.indexOf(n);
    return k < 0 ? order.length : k;
  };
  return [...files]
    .filter(([target]) => isStdInclude(target))
    .map(([target, text]) => libraryEntry(target, text))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** True if an entry matches a search text: name, area, summary or signature. */
export function matchesLibrary(entry: LibraryEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [entry.name, entry.area, entry.summary, entry.instance, entry.witness]
    .join(' ')
    .toLowerCase()
    .includes(q);
}

/**
 * The edit that adds `include "<target>".` to a project text: after the last
 * include, else after the version line. Undefined when the project already
 * includes it.
 */
export function addIncludeChange(text: string, target: string): TextChange | undefined {
  const quoted = new RegExp(
    `^\\s*include\\s+"${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*\\.`,
    'm',
  );
  if (quoted.test(text)) return undefined;
  const lines = text.split('\n');
  let at = -1;
  lines.forEach((line, k) => {
    if (/^\s*include\s+"/.test(line)) at = k;
  });
  if (at < 0) at = lines.findIndex((l) => /^\s*gadgetlab\s+\d+/.test(l));
  const offset = at < 0 ? 0 : lines.slice(0, at + 1).reduce((n, l) => n + l.length + 1, 0);
  const insert = `include "${target}".\n`;
  if (at < 0) return { from: 0, to: 0, insert };
  // the version line may be the last line, without a newline
  if (offset > text.length) return { from: text.length, to: text.length, insert: `\n${insert}` };
  return { from: offset, to: offset, insert };
}
