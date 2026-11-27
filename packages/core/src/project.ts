// Loading a project: the root file and its includes (spec §3, Includes).
import { diagAt, type Block, type Project, type ProjectDiagnostic } from './model';
import { parseFile, type ParsedFile } from './parser';
import { SourceFile } from './source';

/** Reads a file by resolved path or https URL. Injected: disk in the CLI, fetch in the app. */
export type Loader = (path: string) => Promise<string>;

/** The prefix of includes from the bundled standard library (M15): `include "std:sat3".` */
export const STD_PREFIX = 'std:';

/** True for an include target or resolved path of the standard library. */
export function isStdInclude(target: string): boolean {
  return target.startsWith(STD_PREFIX);
}

/**
 * The file of a standard-library include, relative to the repository's
 * `library/` folder: `std:sat3` is `std/sat3.gdg`. Throws on a malformed name.
 */
export function stdLibraryFile(target: string): string {
  const name = target.slice(STD_PREFIX.length);
  if (!/^[a-z][a-z0-9_]*$/.test(name))
    throw new Error(
      `\`${target}\` is not a library name: write \`std:\` and a name such as \`std:sat3\``,
    );
  return `std/${name}.gdg`;
}

/**
 * Resolves an include target against the file that includes it. Allowed are
 * https URLs, relative paths, and (M15) `std:<name>` for the bundled
 * standard library, which resolves to itself.
 */
export function resolveInclude(from: string, target: string): string {
  if (isStdInclude(target)) {
    stdLibraryFile(target);
    return target;
  }
  if (isStdInclude(from))
    throw new Error(
      `a library file includes other library files by \`std:<name>\`, not \`${target}\``,
    );
  if (/^https:\/\//i.test(target)) return target;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) {
    throw new Error(
      `only https URLs, relative paths and \`std:<name>\` can be included, not \`${target}\``,
    );
  }
  if (target.startsWith('/')) {
    throw new Error(
      `\`${target}\` is an absolute path; include files by a path relative to this file`,
    );
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(from)) return new URL(target, from).href;
  const slash = from.lastIndexOf('/');
  return normalisePath((slash >= 0 ? from.slice(0, slash + 1) : '') + target);
}

/** Removes `.` and resolvable `..` segments from a slash-separated path. */
export function normalisePath(path: string): string {
  const absolute = path.startsWith('/');
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else if (seg === '..' && absolute) continue;
    else out.push(seg);
  }
  return (absolute ? '/' : '') + out.join('/');
}

/** Builds the project model from parsed files, the root file first. */
export function buildProject(parsed: ParsedFile[], extra: ProjectDiagnostic[] = []): Project {
  const blocks: Block[] = parsed.flatMap((p) => p.blocks);
  const byName = new Map<string, Block>();
  // implement statements are named after their stub, but are not named blocks
  for (const b of blocks) if (!byName.has(b.name)) byName.set(b.name, b);
  return {
    files: parsed.map((p) => p.file),
    blocks,
    byName,
    diagnostics: [...parsed.flatMap((p) => p.diagnostics), ...extra],
  };
}

/**
 * Loads a project from its root file, following includes. Each file is
 * loaded once, so include cycles are harmless. Throws only if the root file
 * itself cannot be read.
 */
export async function loadProject(root: string, loader: Loader): Promise<Project> {
  const parsed: ParsedFile[] = [];
  const extra: ProjectDiagnostic[] = [];
  const seen = new Set<string>([root]);
  const queue: { path: string; from?: { file: SourceFile; start: number; end: number } }[] = [
    { path: root },
  ];
  while (queue.length > 0) {
    const { path, from } = queue.shift()!;
    let text: string;
    try {
      text = await loader(path);
    } catch (e) {
      if (!from) throw e;
      extra.push(
        diagAt(
          from.file,
          from.start,
          from.end,
          'error',
          `cannot load include \`${path}\`: ${(e as Error).message}`,
        ),
      );
      continue;
    }
    const p = parseFile(new SourceFile(path, text, from !== undefined));
    parsed.push(p);
    for (const inc of p.includes) {
      let resolved: string;
      try {
        resolved = resolveInclude(path, inc.target);
      } catch (e) {
        extra.push(diagAt(p.file, inc.span.start, inc.span.end, 'error', (e as Error).message));
        continue;
      }
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      queue.push({
        path: resolved,
        from: { file: p.file, start: inc.span.start, end: inc.span.end },
      });
    }
  }
  return buildProject(parsed, extra);
}

/**
 * Parses a single project text. Includes are reported as unresolvable; use
 * `loadProject` to follow them.
 */
export function parseProject(text: string, name = 'project.gdg'): Project {
  const p = parseFile(new SourceFile(name, text));
  const extra = p.includes.map((inc) =>
    diagAt(
      p.file,
      inc.span.start,
      inc.span.end,
      'error',
      `the include \`${inc.target}\` cannot be resolved here`,
    ),
  );
  return buildProject([p], extra);
}
