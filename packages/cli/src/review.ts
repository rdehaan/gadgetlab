// The review loop with Claude Code (M25), from the command line:
//
//   gadgetlab take <project.gdg> [--from <file|dir>] [--force] [--json]
//   gadgetlab init [<dir>] [--force]
//
// `take` brings the author's hand-off into the project file. The app saves
// the handed-off project; a browser without file access (Firefox) downloads
// it as `<name>.gdg` or `<name>(1).gdg`. `take` finds the newest such copy
// that is newer than the project file, checks with core's `compareVersions`
// that it is a later version of the project, keeps the old file as
// `<name>.gdg.bak`, writes the new one, and prints the author's changes as a
// line diff, so that the AI sees exactly what the author edited.
//
// `init` prepares a folder for Claude Code: a section in `CLAUDE.md` and the
// skill `.claude/skills/gdg-review/SKILL.md`, with the absolute paths of this
// checkout's CLI and help pages filled in.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, diffHunks, isCopyOf, parseProject, VERSION } from '@gadgetlab/core';

/** The downloads folder: `$GADGETLAB_DOWNLOADS`, `$XDG_DOWNLOAD_DIR`, `user-dirs.dirs`, `~/Downloads`. */
export async function downloadsDir(): Promise<string> {
  const env = process.env.GADGETLAB_DOWNLOADS || process.env.XDG_DOWNLOAD_DIR;
  if (env) return env;
  const home = homedir();
  try {
    const dirs = await readFile(
      join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'user-dirs.dirs'),
      'utf8',
    );
    const m = /^XDG_DOWNLOAD_DIR="([^"]+)"/m.exec(dirs);
    if (m) return m[1]!.replace(/^\$HOME/, home);
  } catch {
    // no XDG user directories
  }
  return join(home, 'Downloads');
}

interface TakeResult {
  gadgetlab: string;
  file: string;
  status: 'taken' | 'none' | 'same' | 'older' | 'invalid';
  message: string;
  from?: string;
  backup?: string;
  current?: number;
  revision?: number;
  rounds?: { n: number; author: string; text: string }[];
  dropped?: string[];
  added?: number;
  removed?: number;
  diff?: string;
}

/** The hunks of a line diff as text, `+`/`-`/` ` per line with the new line numbers. */
function diffText(a: string, b: string): { text: string; added: number; removed: number } {
  const hunks = diffHunks(a, b, 2);
  let added = 0;
  let removed = 0;
  const out: string[] = [];
  for (const h of hunks) {
    out.push(`@@ line ${h.newStart} @@`);
    for (const l of h.lines) {
      if (l.kind === 'add') added++;
      if (l.kind === 'del') removed++;
      out.push(`${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '} ${l.text}`);
    }
  }
  return { text: out.join('\n'), added, removed };
}

export async function takeCommand(args: string[], usage: string): Promise<number> {
  let json = false;
  let force = false;
  let from: string | undefined;
  const positional: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
    else if (a === '--force') force = true;
    else if (a === '--from') {
      from = args[++k];
      if (!from) {
        console.error('gadgetlab take: --from needs a file or a folder');
        return 2;
      }
    } else if (a.startsWith('-')) {
      console.error(`gadgetlab take: unknown option ${a}\n${usage}`);
      return 2;
    } else positional.push(a);
  }
  const [file] = positional;
  if (!file || positional.length > 1) {
    console.error(usage);
    return 2;
  }
  let text: string;
  let mtime: number;
  try {
    text = await readFile(file, 'utf8');
    mtime = (await stat(file)).mtimeMs;
  } catch (e) {
    console.error(`gadgetlab take: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  const result: TakeResult = { gadgetlab: VERSION, file, status: 'none', message: '' };
  const print = (code: number) => {
    if (json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${file}: ${result.message}`);
      if (result.status === 'taken') {
        for (const r of result.rounds ?? [])
          console.log(`  round ${r.n} (${r.author}): ${r.text.replace(/\n+/g, ' ')}`);
        if (result.dropped?.length)
          console.log(
            `  warning: the new version drops ${result.dropped.join(', ')} (the protocol keeps all history)`,
          );
        console.log(
          `  ${result.added} line${result.added === 1 ? '' : 's'} added, ${result.removed} removed; the old version is in ${result.backup}`,
        );
        if (result.diff) console.log(`\n${result.diff}`);
      }
    }
    return code;
  };

  // the candidate: a named file, or the newest download of this project that is newer than it
  let candidate: string | undefined;
  const target = from ?? (await downloadsDir());
  let isDir = false;
  try {
    isDir = (await stat(target)).isDirectory();
  } catch {
    if (from) {
      console.error(`gadgetlab take: cannot read ${from}`);
      return 2;
    }
  }
  if (from && !isDir) candidate = from;
  else if (isDir) {
    let best = -1;
    for (const name of await readdir(target)) {
      if (!isCopyOf(file, name)) continue;
      const p = join(target, name);
      const t = (await stat(p)).mtimeMs;
      if (resolve(p) !== resolve(file) && t > mtime && t > best) {
        best = t;
        candidate = p;
      }
    }
  }
  if (!candidate) {
    result.message = `no copy of ${basename(file)} newer than the project file in ${target}`;
    return print(1);
  }
  result.from = candidate;
  const next = await readFile(candidate, 'utf8');
  const c = compareVersions(parseProject(text, file), parseProject(next, file));
  result.current = c.current;
  result.revision = c.next;
  if (c.verdict === 'same') {
    result.status = 'same';
    result.message = `${candidate} is the same as the project file: nothing to take`;
    return print(1);
  }
  if (c.verdict === 'invalid' || (c.verdict === 'older' && !force)) {
    result.status = c.verdict;
    result.message = `not taken from ${candidate}: ${c.message}${c.verdict === 'older' ? ' (--force takes it anyway)' : ''}`;
    return print(1);
  }
  const backup = `${file}.bak`;
  await writeFile(backup, text, 'utf8');
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, next, 'utf8');
  await rename(tmp, file);
  const d = diffText(text, next);
  Object.assign(result, {
    status: 'taken',
    message: `took ${candidate} (round ${c.current} → ${c.next})`,
    backup,
    rounds: c.rounds.map((r) => ({ n: r.n, author: r.author, text: r.text })),
    dropped: c.dropped,
    added: d.added,
    removed: d.removed,
    diff: d.text,
  });
  return print(0);
}

// ---------------------------------------------------------------------------
// init

const BEGIN = '<!-- gadgetlab:begin';
const END = '<!-- gadgetlab:end -->';

/** The templates with this checkout's paths filled in. */
async function template(name: string): Promise<string> {
  const text = await readFile(new URL(`../templates/${name}`, import.meta.url), 'utf8');
  const bin = fileURLToPath(new URL('../bin/gadgetlab.mjs', import.meta.url));
  const help = fileURLToPath(new URL('../../../help/', import.meta.url)).replace(/\/$/, '');
  return text
    .replaceAll('{{gadgetlab}}', `node ${bin}`)
    .replaceAll('{{help}}', help)
    .replaceAll('{{version}}', VERSION);
}

export async function initCommand(args: string[], usage: string): Promise<number> {
  let force = false;
  const positional: string[] = [];
  for (const a of args) {
    if (a === '--force') force = true;
    else if (a.startsWith('-')) {
      console.error(`gadgetlab init: unknown option ${a}\n${usage}`);
      return 2;
    } else positional.push(a);
  }
  if (positional.length > 1) {
    console.error(usage);
    return 2;
  }
  const dir = positional[0] ?? '.';
  const done: string[] = [];
  try {
    await mkdir(dir, { recursive: true });
    // CLAUDE.md: our section, between markers, so that a rerun replaces it and leaves the rest alone
    const section = (await template('CLAUDE.md')).trimEnd();
    const claude = join(dir, 'CLAUDE.md');
    if (!existsSync(claude)) {
      await writeFile(claude, `${section}\n`, 'utf8');
      done.push(`wrote ${claude}`);
    } else {
      const old = await readFile(claude, 'utf8');
      const a = old.indexOf(BEGIN);
      const b = old.indexOf(END);
      const text =
        a >= 0 && b > a
          ? old.slice(0, a) + section + old.slice(b + END.length)
          : `${old.trimEnd()}\n\n${section}\n`;
      await writeFile(claude, text, 'utf8');
      done.push(
        `${a >= 0 && b > a ? 'updated the GadgetLab section of' : 'added a GadgetLab section to'} ${claude}`,
      );
    }
    const skill = join(dir, '.claude', 'skills', 'gdg-review', 'SKILL.md');
    if (existsSync(skill) && !force) done.push(`kept ${skill} (--force rewrites it)`);
    else {
      await mkdir(dirname(skill), { recursive: true });
      await writeFile(skill, await template('SKILL.md'), 'utf8');
      done.push(`wrote ${skill}`);
    }
  } catch (e) {
    console.error(`gadgetlab init: ${(e as Error).message}`);
    return 2;
  }
  console.log(
    [
      ...done,
      '',
      `Start Claude Code in ${resolve(dir)} and give it your proof sketch, or run /gdg-review.`,
      'The whole workflow: the guide page "Working with Claude Code".',
    ].join('\n'),
  );
  return 0;
}
