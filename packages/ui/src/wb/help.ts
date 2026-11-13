// The Help area's content (spec §8, "Help: user guide and AI reference"):
// Markdown files from `help/`, bundled into the app so that they work
// offline. Guide pages are `help/guide/<slug>.md`; the AI reference is
// `help/ai-reference.md`.
import { Marked, type Tokens } from 'marked';

const guideFiles = import.meta.glob('../../../../help/guide/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const aiFiles = import.meta.glob('../../../../help/ai-reference.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Sidebar order of the guide; pages not listed follow alphabetically. */
const ORDER = [
  'getting-started',
  'tutorial',
  'concepts',
  'workbench',
  'canvas',
  'properties',
  'compose',
  'reductions',
  'witness-maps',
  'quantified',
  'language',
  'lint',
  'cli',
  'keyboard',
  'faq',
];

export interface HelpPage {
  /** `guide/<slug>` or `ai`. */
  id: string;
  title: string;
  markdown: string;
}

function title(md: string, fallback: string): string {
  return /^#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? fallback;
}

export const GUIDE: HelpPage[] = Object.entries(guideFiles)
  .map(([path, md]) => {
    const slug = path.replace(/^.*\//, '').replace(/\.md$/, '');
    return { id: `guide/${slug}`, title: title(md, slug), markdown: md };
  })
  .sort((a, b) => {
    const ka = ORDER.indexOf(a.id.slice(6));
    const kb = ORDER.indexOf(b.id.slice(6));
    return (ka < 0 ? 99 : ka) - (kb < 0 ? 99 : kb) || a.id.localeCompare(b.id);
  });

export const AI_REFERENCE: HelpPage = {
  id: 'ai',
  title: 'AI reference',
  markdown: Object.values(aiFiles)[0] ?? '# AI reference\n\nNot bundled.',
};

export function findPage(id: string): HelpPage | undefined {
  if (id === 'ai' || id === 'ai-reference') return AI_REFERENCE;
  return GUIDE.find((p) => p.id === id);
}

/** A heading's anchor: lower case, words joined by `-`. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]*>|`/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Renders help Markdown to HTML. Raw HTML in the sources is not passed
 * through: HTML comments (the generated-section markers) are dropped and any
 * other HTML is shown as text. Links to other help pages (`lint.md#l05`,
 * `../ai-reference.md`) become in-app links handled by the viewer.
 */
const marked = new Marked({
  gfm: true,
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      const raw = token.raw;
      return /^\s*<!--[\s\S]*-->\s*$/.test(raw) ? '' : escapeHtml(raw);
    },
    heading(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, token: Tokens.Heading) {
      const inner = this.parser.parseInline(token.tokens);
      return `<h${token.depth} id="${slugify(token.text)}">${inner}</h${token.depth}>\n`;
    },
    link(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, token: Tokens.Link) {
      const inner = this.parser.parseInline(token.tokens);
      const target = helpLinkTarget(token.href);
      if (target) return `<a href="#help=${target}" data-help="${escapeHtml(target)}">${inner}</a>`;
      if (/^https?:\/\//.test(token.href))
        return `<a href="${escapeHtml(token.href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      return `<a href="${escapeHtml(token.href)}">${inner}</a>`;
    },
  },
});

/** `lint.md#l05` → `guide/lint#l05`; `../ai-reference.md` → `ai`; other links → undefined. */
export function helpLinkTarget(href: string): string | undefined {
  const m = /^(?:\.\/|\.\.\/)*(?:guide\/)?([a-z0-9-]+)\.md(#[\w-]+)?$/.exec(href);
  if (!m) return undefined;
  const page = m[1] === 'ai-reference' ? 'ai' : `guide/${m[1]}`;
  return page + (m[2] ?? '');
}

export function renderMarkdown(md: string): string {
  return marked.parse(md, { async: false });
}

/** Plain text of a page, for search. */
function plain(md: string): string {
  return md.replace(/<!--[\s\S]*?-->/g, '').replace(/[`*_#>|]/g, ' ');
}

export interface SearchHit {
  page: HelpPage;
  snippet: string;
}

/** Full-text search over the guide: pages containing every query word, title matches first. */
export function searchGuide(query: string): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits: (SearchHit & { score: number })[] = [];
  for (const page of [...GUIDE, AI_REFERENCE]) {
    const text = plain(page.markdown);
    const lower = text.toLowerCase();
    if (!words.every((w) => lower.includes(w))) continue;
    const at = lower.indexOf(words[0]!);
    const snippet = text
      .slice(Math.max(0, at - 60), at + 100)
      .replace(/\s+/g, ' ')
      .trim();
    const score = words.filter((w) => page.title.toLowerCase().includes(w)).length;
    hits.push({ page, snippet, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

/**
 * One-paragraph summaries of block keywords and sub-blocks, for hover in
 * the editor: the first paragraph under each heading of the language page
 * whose text is a keyword in backticks, such as "### `problem`".
 */
export const KEYWORD_SUMMARIES: Map<string, { summary: string; anchor: string }> = (() => {
  const out = new Map<string, { summary: string; anchor: string }>();
  const md = findPage('guide/language')?.markdown ?? '';
  const lines = md.split('\n');
  for (let k = 0; k < lines.length; k++) {
    const h = /^#{2,4}\s+`([a-z][a-z ]*)`\s*$/.exec(lines[k]!);
    if (!h) continue;
    const para: string[] = [];
    let j = k + 1;
    while (j < lines.length && lines[j]!.trim() === '') j++;
    while (j < lines.length && lines[j]!.trim() !== '' && !lines[j]!.startsWith('#'))
      para.push(lines[j++]!.trim());
    if (para.length) out.set(h[1]!, { summary: para.join(' '), anchor: slugify(`\`${h[1]}\``) });
  }
  return out;
})();
