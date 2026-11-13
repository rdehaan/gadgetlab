// Builds the release archive `gadgetlab-<version>.zip` from the built site in
// packages/ui/dist (spec §10, "Run without building"). Run `pnpm build` first,
// or use `pnpm release-archive`, which does both.
//
//   node scripts/release-archive.mjs [--out <dir>] [--extract <dir>]
//
// --out      where the zip is written (default: release/)
// --extract  also unzip the archive into this directory, to test it as a
//            downloaded release: it then holds gadgetlab-<version>/
//
// Zipping and unzipping use python3's zipfile module, so the only tool needed
// besides Node is the one the README tells people to serve the folder with.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const k = args.indexOf(name);
  return k >= 0 ? args[k + 1] : undefined;
};
const out = resolve(arg('--out') ?? join(root, 'release'));
const extract = arg('--extract') ? resolve(arg('--extract')) : undefined;

const version = /VERSION = '([^']+)'/.exec(
  readFileSync(join(root, 'packages/core/src/version.ts'), 'utf8'),
)?.[1];
if (!version) throw new Error('cannot read the version from packages/core/src/version.ts');
// a release tag must name the version that is built in
const tag = process.env.GITHUB_REF_NAME;
if (process.env.GITHUB_REF_TYPE === 'tag' && tag && tag !== `v${version}`) {
  console.error(`release-archive: the tag ${tag} does not match the version ${version}`);
  process.exit(1);
}
const dist = join(root, 'packages/ui/dist');
if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'sw.js'))) {
  console.error(
    'release-archive: packages/ui/dist is missing or incomplete; run `pnpm build` first',
  );
  process.exit(1);
}

const python = (argv, cwd) => {
  const r = spawnSync('python3', argv, { cwd, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('release-archive: python3 failed');
    process.exit(1);
  }
};

const name = `gadgetlab-${version}`;
const stage = mkdtempSync(join(tmpdir(), 'gadgetlab-release-'));
cpSync(dist, join(stage, name), { recursive: true });
cpSync(join(root, 'LICENSE'), join(stage, name, 'LICENSE'));
mkdirSync(out, { recursive: true });
const zip = join(out, `${name}.zip`);
rmSync(zip, { force: true });
python(['-m', 'zipfile', '-c', zip, name], stage);
rmSync(stage, { recursive: true, force: true });
console.log(`release-archive: wrote ${zip}`);

if (extract) {
  rmSync(join(extract, name), { recursive: true, force: true });
  mkdirSync(extract, { recursive: true });
  python(['-m', 'zipfile', '-e', zip, extract]);
  console.log(`release-archive: extracted to ${join(extract, name)}`);
}
