// Writes `examples/<name>.expected.json` from a fresh check of the example.
// Use it only for a new example or after checking the new values by hand
// (see examples/README.md): `pnpm gen-golden <name> …`.
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createNodePool } from '../packages/engine/src/node';
import { checkProject, loadProject } from '../packages/core/src/index';

const dir = fileURLToPath(new URL('../examples/', import.meta.url));
const names = process.argv.slice(2);
if (names.length === 0) {
  console.error('usage: pnpm gen-golden <example name> …');
  process.exit(2);
}
const engine = createNodePool();
let failed = false;
for (const name of names) {
  const project = await loadProject(`${dir}${name}.gdg`, (p) => readFile(p, 'utf8'));
  const report = await checkProject(project, engine, { concurrency: engine.size });
  const rows = (r: { rows: string[][] }) => r.rows.map((x) => x.join(' '));
  const golden = {
    statuses: Object.fromEntries(report.objects.map((o) => [o.name, o.status])),
    relations: Object.fromEntries(
      report.objects.filter((o) => o.relation).map((o) => [o.name, rows(o.relation!)]),
    ),
    sides: Object.fromEntries(
      report.objects
        .filter((o) => o.sides)
        .map((o) => [
          o.name,
          Object.fromEntries(Object.entries(o.sides!).map(([k, v]) => [k, rows(v)])),
        ]),
    ),
    tests: Object.fromEntries(
      report.objects.filter((o) => o.test).map((o) => [o.name, o.test!.summary]),
    ),
  };
  if (!report.ok || report.diagnostics.length > 0) {
    console.error(`${name}: the check does not pass cleanly; no golden file written`);
    failed = true;
    continue;
  }
  writeFileSync(`${dir}${name}.expected.json`, `${JSON.stringify(golden, null, 2)}\n`);
  console.log(`wrote examples/${name}.expected.json`);
}
await engine.dispose();
process.exit(failed ? 1 : 0);
