// Documentation tests (spec §8, "Keeping the documentation true"): the help
// Markdown must agree with the implementation.
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import { CLINGO_VERSION, CLINGO_WASM_VERSION } from '@gadgetlab/engine';
import {
  BLOCK_KINDS,
  checkProject,
  FORMAT_VERSION,
  generatedRegions,
  GENERATED,
  GUIDE_ORDER,
  lint,
  LINT_CODES,
  llmsTxt,
  parseProject,
  regenerate,
  RESERVED,
  RESERVED_PREFIX,
  SUB_BLOCKS,
  VERSION,
} from '../src/index';
import { examplesDir, exampleText } from './helpers';

const helpDir = new URL('../../../help/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, helpDir), 'utf8');
const files: Record<string, string> = {
  'ai-reference.md': read('ai-reference.md'),
  ...Object.fromEntries(
    readdirSync(new URL('guide/', helpDir))
      .filter((f) => f.endsWith('.md'))
      .map((f) => [`guide/${f}`, read(`guide/${f}`)]),
  ),
};
const EXAMPLE = exampleText('sat3_to_col3');

interface CodeBlock {
  file: string;
  line: number;
  info: string;
  text: string;
}

/** Fenced code blocks, with their info string. */
function codeBlocks(file: string, md: string): CodeBlock[] {
  const out: CodeBlock[] = [];
  const lines = md.split('\n');
  for (let k = 0; k < lines.length; k++) {
    const open = /^```(.*)$/.exec(lines[k]!);
    if (!open) continue;
    const start = k;
    const body: string[] = [];
    for (k++; k < lines.length && !/^```\s*$/.test(lines[k]!); k++) body.push(lines[k]!);
    out.push({ file, line: start + 1, info: open[1]!.trim(), text: body.join('\n') });
  }
  return out;
}

const blocks = Object.entries(files).flatMap(([f, md]) => codeBlocks(f, md));
const gdg = blocks.filter((b) => b.info.split(/\s+/)[0] === 'gdg');
const where = (b: CodeBlock) => `${b.file}:${b.line} (${b.info})`;

/**
 * A project for a `gdg` block: the block itself if it starts with the
 * version line; otherwise the worked example with the fragment appended,
 * and example blocks of the same names left out.
 */
function projectFor(b: CodeBlock) {
  if (/^\s*(%.*\n\s*)*gadgetlab\b/.test(b.text)) return parseProject(b.text, 'doc.gdg');
  const names = new Set(parseProject(`gadgetlab 1\n${b.text}`).blocks.map((x) => x.name));
  const example = parseProject(EXAMPLE, 'doc.gdg');
  let base = EXAMPLE;
  for (const x of [...example.blocks].reverse())
    if (names.has(x.name)) base = base.slice(0, x.span.start) + base.slice(x.span.end);
  return parseProject(`${base}\n${b.text}\n`, 'doc.gdg');
}

describe('generated sections', () => {
  for (const [f, md] of Object.entries(files)) {
    it(`${f} is up to date (run pnpm gen-help)`, () => {
      expect(regenerate(md, { example: EXAMPLE })).toBe(md);
    });
  }

  it('every generator is used somewhere', () => {
    const used = new Set(Object.values(files).flatMap(generatedRegions));
    expect([...used].sort()).toEqual(Object.keys(GENERATED).sort());
  });
});

describe('code blocks', () => {
  it('there are gdg blocks of every kind', () => {
    expect(gdg.some((b) => b.info === 'gdg')).toBe(true);
    expect(gdg.some((b) => b.info.startsWith('gdg check'))).toBe(true);
    expect(gdg.some((b) => b.info.startsWith('gdg lint'))).toBe(true);
  });

  it('every code block has a language tag', () => {
    expect(blocks.filter((b) => b.info === '').map(where)).toEqual([]);
  });

  // an excerpt of an example project is checked with that project, by the golden tests
  for (const b of gdg.filter((x) => x.info.startsWith('gdg excerpt'))) {
    it(`${where(b)} is taken verbatim from its example`, () => {
      const file = b.info.split(/\s+/)[2] ?? '';
      expect(file).toMatch(/^[a-z][A-Za-z0-9_]*\.gdg$/);
      const text = readFileSync(new URL(file, examplesDir), 'utf8');
      expect(text.includes(b.text), `not found in examples/${file}`).toBe(true);
    });
  }

  for (const b of gdg.filter(
    (x) => !x.info.startsWith('gdg lint') && !x.info.startsWith('gdg excerpt'),
  )) {
    it(`${where(b)} parses and passes lint`, () => {
      const p = projectFor(b);
      const errors = [...p.diagnostics, ...lint(p)].filter((d) => d.severity === 'error');
      expect(errors.map((d) => `${d.line}:${d.col} ${d.code ?? ''} ${d.message}`)).toEqual([]);
    });
  }

  for (const b of gdg.filter((x) => x.info.startsWith('gdg lint'))) {
    const code = b.info.split(/\s+/)[2]!;
    it(`${where(b)} produces ${code}`, () => {
      const p = projectFor(b);
      const codes = [...p.diagnostics, ...lint(p)].map((d) => d.code);
      expect(codes).toContain(code);
    });
  }

  const engine = createNodeEngine();
  afterAll(() => engine.dispose());

  for (const b of gdg.filter((x) => x.info.startsWith('gdg check'))) {
    it(`${where(b)} checks with the expected statuses`, async () => {
      const m = /^%\s*expect:\s*(.+)$/m.exec(b.text.trim().split('\n').at(-1)!);
      expect(m, 'a gdg check block ends with `% expect: name=status …`').toBeTruthy();
      const expected = Object.fromEntries(
        m![1]!
          .trim()
          .split(/\s+/)
          .map((kv) => kv.split('=')),
      );
      const report = await checkProject(parseProject(b.text, 'doc.gdg'), engine);
      expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const got = Object.fromEntries(report.objects.map((o) => [o.name, o.status]));
      for (const k of Object.keys(expected)) expect([k, got[k]]).toEqual([k, expected[k]]);
    });
  }
});

describe('content', () => {
  it('the lint page and the AI reference have an entry for every lint code', () => {
    for (const f of ['guide/lint.md', 'ai-reference.md'])
      for (const c of LINT_CODES)
        expect(files[f], `${f} ${c.code}`).toMatch(new RegExp(`^### ${c.code}$`, 'm'));
  });

  it('every lint code has a checked failing example', () => {
    const shown = new Set(
      gdg.filter((b) => b.info.startsWith('gdg lint')).map((b) => b.info.split(/\s+/)[2]),
    );
    expect(LINT_CODES.filter((c) => !shown.has(c.code)).map((c) => c.code)).toEqual([]);
  });

  it('the AI reference stays below 25,000 words', () => {
    const words = files['ai-reference.md']!.split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThan(25_000);
  });

  it('the AI reference has its twelve parts, in order', () => {
    const parts = [...files['ai-reference.md']!.matchAll(/^## (\d+)\. /gm)].map((m) =>
      Number(m[1]),
    );
    expect(parts).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('the version stamp names the tool, format and clingo versions', () => {
    const stamp = files['ai-reference.md']!.slice(files['ai-reference.md']!.indexOf('## 12.'));
    expect(stamp).toContain(`GadgetLab ${VERSION}`);
    expect(stamp).toContain(`project format ${FORMAT_VERSION}`);
    expect(stamp).toContain(`clingo-wasm ${CLINGO_WASM_VERSION}`);
    expect(stamp).toContain(`clingo ${CLINGO_VERSION}`);
  });

  it('both help tabs cover every block, sub-block, reserved name and lint code', () => {
    const guide = Object.entries(files)
      .filter(([f]) => f.startsWith('guide/'))
      .map(([, md]) => md)
      .join('\n');
    const tabs = { 'the user guide': guide, 'the AI reference': files['ai-reference.md']! };
    const names = [
      ...BLOCK_KINDS,
      'composite',
      'stub',
      'include',
      ...new Set(Object.values(SUB_BLOCKS).flatMap((list) => list.map((s) => s.name))),
      ...RESERVED.map((r) => `${r.name}/${r.arity}`),
      RESERVED_PREFIX,
      'self',
      ...LINT_CODES.map((c) => c.code),
    ];
    for (const [tab, md] of Object.entries(tabs)) {
      // a name counts when it stands in code, as `name`, `name/2`, `name(` or `name {`
      const missing = names.filter((n) => {
        const bare = n.replace(/\/\d+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return !new RegExp(`(^|[^A-Za-z0-9_])${bare}([^A-Za-z0-9]|$)`, 'm').test(md);
      });
      expect(missing, `not mentioned in ${tab}`).toEqual([]);
    }
  });

  it('the guide order lists exactly the guide pages, and llms.txt links to every one', () => {
    const slugs = Object.keys(files)
      .filter((f) => f.startsWith('guide/'))
      .map((f) => f.slice(6, -3));
    expect([...GUIDE_ORDER].sort()).toEqual(slugs.sort());
    const llms = llmsTxt({
      version: VERSION,
      guide: slugs.map((slug) => ({ slug, markdown: files[`guide/${slug}.md`]! })),
      examples: [{ file: 'sat3_to_col3.gdg', title: 'Worked example' }],
    });
    for (const slug of slugs) expect(llms).toContain(`(guide/${slug}.md)`);
    expect(llms).toContain('(ai-reference.md)');
    expect(llms).toContain('(examples/sat3_to_col3.gdg)');
    expect(llms).toContain(`GadgetLab ${VERSION}`);
    // sidebar order, not alphabetical
    expect(llms.indexOf('guide/getting-started.md')).toBeLessThan(llms.indexOf('guide/cli.md'));
  });

  it('every package has the version of the app', () => {
    for (const pkg of ['core', 'engine', 'ui', 'cli']) {
      const json = JSON.parse(
        readFileSync(new URL(`../../${pkg}/package.json`, import.meta.url), 'utf8'),
      ) as { version: string };
      expect(json.version, pkg).toBe(VERSION);
    }
  });

  it('hover summaries exist for every block keyword', () => {
    const md = files['guide/language.md']!;
    for (const k of [
      'problem',
      'instance',
      'gadget',
      'composite',
      'stub',
      'contract',
      'property',
      'implement',
      'reduction',
      'test',
    ])
      expect(md).toMatch(new RegExp(`^### \`${k}\`$`, 'm'));
  });

  it('links between help pages point to pages that exist', () => {
    for (const [f, md] of Object.entries(files))
      for (const m of md.matchAll(/\]\(([a-z0-9./-]+\.md)(#[\w-]+)?\)/g)) {
        const target = m[1]!.replace(/^\.\.\//, '').replace(/^\.\//, '');
        const path =
          target.includes('/') || target === 'ai-reference.md' ? target : `guide/${target}`;
        expect(files[path], `${f} links to ${m[1]}`).toBeDefined();
      }
  });
});
