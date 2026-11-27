// Include management (spec §3, "Includes", and §10, "Library"): where the
// text of an included file comes from. A file fetched from a URL is cached in
// IndexedDB with its fetch time, so that the project works offline and the
// library does not change under it; a refresh fetches it again. A relative
// include resolves against the URL the project came from, against a folder
// the user chose, or against the library files bundled with the examples.
import { idbDelete, idbGet, idbPut } from '../idb';
import { LIBRARY, STD_LIBRARY } from './examples';

export interface IncludeInfo {
  /** The path as core resolved it: an https URL, or a path relative to the project. */
  path: string;
  /** Where the text came from. */
  source: 'network' | 'cache' | 'folder' | 'bundled' | 'library';
  /** The URL fetched, for `network` and `cache`. */
  url?: string;
  /** When the text was fetched (`network`, `cache`). */
  fetchedAt?: number;
}

interface StoredInclude {
  url: string;
  text: string;
  fetchedAt: number;
}

export interface IncludeContext {
  /** The URL the project was loaded from (`?src=`), if any. */
  origin?: string | undefined;
  /** A folder chosen for relative includes, if any. */
  folder?: FileSystemDirectoryHandle | undefined;
}

const memory = new Map<string, StoredInclude>();

/** True for the URLs the app fetches: https anywhere, and its own origin. */
export function fetchable(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.origin === location.origin;
  } catch {
    return false;
  }
}

async function fetchText(url: string): Promise<string> {
  if (!fetchable(url)) throw new Error('only https URLs can be loaded');
  let r: Response;
  try {
    r = await fetch(url, { cache: 'no-cache' });
  } catch {
    throw new Error('the file could not be fetched (offline, or the server does not allow it)');
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

/** The text at a URL: from the cache if it is there, else from the network (and then cached). */
async function cachedFetch(url: string): Promise<StoredInclude & { hit: boolean }> {
  const m = memory.get(url) ?? (await idbGet<StoredInclude>('includes', url));
  if (m) {
    memory.set(url, m);
    return { ...m, hit: true };
  }
  const entry = { url, text: await fetchText(url), fetchedAt: Date.now() };
  memory.set(url, entry);
  await idbPut('includes', url, entry);
  return { ...entry, hit: false };
}

/** Forgets the cached copy of a URL, so that the next load fetches it again. */
export async function forgetInclude(url: string): Promise<void> {
  memory.delete(url);
  await idbDelete('includes', url);
}

/** Fetches a URL again; on failure the cached copy stays. */
export async function refreshInclude(url: string): Promise<void> {
  const entry = { url, text: await fetchText(url), fetchedAt: Date.now() };
  memory.set(url, entry);
  await idbPut('includes', url, entry);
}

async function readFromFolder(folder: FileSystemDirectoryHandle, path: string): Promise<string> {
  const parts = path.split('/').filter((s) => s && s !== '.');
  if (parts.includes('..')) throw new Error('the path leaves the chosen folder');
  let dir = folder;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  const file = await dir.getFileHandle(parts[parts.length - 1]!);
  return (await file.getFile()).text();
}

/**
 * Loads one included file and records where it came from. `path` is what
 * core's `resolveInclude` made of the include target.
 */
export async function loadInclude(
  path: string,
  ctx: IncludeContext,
  seen: IncludeInfo[],
): Promise<string> {
  // the standard library (M15) is bundled with the app, so it works offline
  if (path.startsWith('std:')) {
    const text = STD_LIBRARY.get(path);
    if (text === undefined) throw new Error(`there is no \`${path}\` in the standard library`);
    seen.push({ path, source: 'library' });
    return text;
  }
  if (/^https:\/\//i.test(path)) {
    const r = await cachedFetch(path);
    seen.push({ path, source: r.hit ? 'cache' : 'network', url: path, fetchedAt: r.fetchedAt });
    return r.text;
  }
  const rel = path.replace(/^\.\//, '');
  if (ctx.origin) {
    const url = new URL(rel, ctx.origin).href;
    const r = await cachedFetch(url);
    seen.push({ path, source: r.hit ? 'cache' : 'network', url, fetchedAt: r.fetchedAt });
    return r.text;
  }
  if (ctx.folder) {
    try {
      const text = await readFromFolder(ctx.folder, rel);
      seen.push({ path, source: 'folder' });
      return text;
    } catch (e) {
      if (!LIBRARY.has(rel)) {
        throw new Error(
          `not found in the folder \`${ctx.folder.name}\` (${(e as Error).message})`,
          { cause: e },
        );
      }
    }
  }
  const bundled = LIBRARY.get(rel);
  if (bundled !== undefined) {
    seen.push({ path, source: 'bundled' });
    return bundled;
  }
  throw new Error(
    'a relative include needs a place to resolve against: open the project from a URL, or choose its folder under "Included files"',
  );
}
