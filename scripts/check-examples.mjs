// Runs the CLI over every example project. Until milestone 1 there are no
// examples and no checker, so this only lists what it would check.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const files = readdirSync(new URL('../examples/', import.meta.url)).filter((f) => f.endsWith('.gdg'));
if (files.length === 0) {
  console.log('check-examples: no example projects yet (milestone 1 adds them).');
  process.exit(0);
}
let failed = 0;
for (const f of files) {
  const r = spawnSync('pnpm', ['cli', 'check', `examples/${f}`], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
