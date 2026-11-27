// A small Vite plugin for the files the build publishes beside the app
// (spec §8 and §10): the AI reference and the guide pages as raw Markdown,
// `llms.txt`, the example projects, and the service worker with the list of
// files to cache. The development server serves the same paths.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { llmsTxt } from '../../core/src/llms';
import { VERSION } from '../../core/src/version';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const TYPES: Record<string, string> = {
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  gdg: 'text/plain; charset=utf-8',
  json: 'application/json',
};

function list(dir: string, ext: string): string[] {
  return readdirSync(join(root, dir))
    .filter((f) => f.endsWith(ext))
    .sort();
}

/** The published files: path relative to the app's root, and content. */
export function staticFiles(): Map<string, string> {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const out = new Map<string, string>();
  out.set('ai-reference.md', read('help/ai-reference.md'));
  const guide = list('help/guide', '.md').map((f) => ({
    slug: f.slice(0, -3),
    markdown: read(`help/guide/${f}`),
  }));
  for (const p of guide) out.set(`guide/${p.slug}.md`, p.markdown);
  for (const f of list('examples', '.gdg')) out.set(`examples/${f}`, read(`examples/${f}`));
  for (const f of list('examples/lib', '.gdg')) {
    out.set(`examples/lib/${f}`, read(`examples/lib/${f}`));
  }
  // the standard library (M15), raw, for people and agents who read it outside the app
  for (const f of list('library/std', '.gdg')) out.set(`library/std/${f}`, read(`library/std/${f}`));
  const galleryText = read('examples/gallery.json');
  out.set('examples/gallery.json', galleryText);
  const gallery = JSON.parse(galleryText) as { file: string; title: string }[];
  out.set('llms.txt', llmsTxt({ version: VERSION, guide, examples: gallery }));
  return out;
}

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((f) => {
    const path = join(dir, f);
    return statSync(path).isDirectory()
      ? walk(path, base)
      : [relative(base, path).split(sep).join('/')];
  });
}

/** Files the service worker does not fetch ahead: itself, and the unused threaded solver. */
const NOT_CACHED = /^sw\.js$|(^|\/)clingo-mt[-.]/;

export function publishStaticFiles(): Plugin {
  let outDir = '';
  return {
    name: 'gadgetlab-static-files',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '/').split('?')[0]!).replace(/^\/+/, '');
        const text = staticFiles().get(path);
        if (text === undefined) return next();
        const ext = path.slice(path.lastIndexOf('.') + 1);
        res.setHeader('content-type', TYPES[ext] ?? 'text/plain; charset=utf-8');
        res.end(text);
      });
    },
    generateBundle() {
      for (const [fileName, source] of staticFiles()) {
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
    // after everything is written, including the files of `public/`
    closeBundle() {
      let files: string[];
      try {
        files = walk(outDir)
          .filter((f) => !NOT_CACHED.test(f))
          .sort();
      } catch {
        return; // nothing was written (a failed build)
      }
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const head =
        `const CACHE = 'gadgetlab-${hash.digest('hex').slice(0, 16)}';\n` +
        `const FILES = ${JSON.stringify(['./', ...files.map((f) => `./${f}`)])};\n`;
      const body = readFileSync(fileURLToPath(new URL('./sw.js', import.meta.url)), 'utf8');
      writeFileSync(join(outDir, 'sw.js'), head + body);
    },
  };
}
