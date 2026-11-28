// The order of the guide pages, and the `llms.txt` file published at the
// app's root (spec §8: "A file `llms.txt` at the same root links to it and to
// the guide pages, also published raw"). This module imports nothing, so the
// build configuration can use it directly.

/** Sidebar order of the guide, by page slug (`help/guide/<slug>.md`). */
export const GUIDE_ORDER: readonly string[] = [
  'getting-started',
  'tutorial',
  'exercise',
  'concepts',
  'workbench',
  'canvas',
  'trust',
  'library',
  'properties',
  'compose',
  'synthesis',
  'reductions',
  'witness-maps',
  'reduction-kinds',
  'families',
  'evidence',
  'parameterised',
  'quantified',
  'sharing',
  'latex',
  'review',
  'claude-code',
  'examples',
  'language',
  'lint',
  'cli',
  'keyboard',
  'faq',
];

/** Sorts guide slugs in sidebar order; pages not listed follow alphabetically. */
export function orderGuide<T>(pages: T[], slug: (p: T) => string): T[] {
  const rank = (s: string) => {
    const k = GUIDE_ORDER.indexOf(s);
    return k < 0 ? GUIDE_ORDER.length : k;
  };
  return [...pages].sort((a, b) => rank(slug(a)) - rank(slug(b)) || slug(a).localeCompare(slug(b)));
}

/** The first heading of a Markdown page. */
export function markdownTitle(markdown: string, fallback: string): string {
  return /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? fallback;
}

export interface LlmsInput {
  version: string;
  /** Guide pages: slug and Markdown text. */
  guide: { slug: string; markdown: string }[];
  /** Example projects: file name and title. */
  examples: { file: string; title: string }[];
}

/** The text of `llms.txt`. Links are relative to the app's root. */
export function llmsTxt(input: LlmsInput): string {
  const guide = orderGuide(input.guide, (p) => p.slug);
  const lines = [
    '# GadgetLab',
    '',
    `> GadgetLab ${input.version} is a browser workbench for designing, checking and composing reduction gadgets, such as those of NP-hardness proofs. A project is one text file (\`.gdg\`) of blocks whose bodies are clingo (answer set programming). Everything is checked exhaustively by the solver, in the browser or with the command-line checker.`,
    '',
    'To read, write or check projects, read the AI reference first. It is one self-contained page with the full grammar, semantics, lint codes, CLI and JSON output.',
    '',
    '## AI reference',
    '',
    '- [AI reference](ai-reference.md): the complete and exact specification of the language and its checks',
    '',
    '## User guide',
    '',
    ...guide.map((p) => `- [${markdownTitle(p.markdown, p.slug)}](guide/${p.slug}.md)`),
    '',
    '## Examples',
    '',
    ...input.examples.map((e) => `- [${e.title}](examples/${e.file})`),
    '',
  ];
  return lines.join('\n');
}
