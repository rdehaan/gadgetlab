// Rewrites the generated sections of the help Markdown from core (spec §8,
// "Keeping the documentation true"). Run with `pnpm gen-help`.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regenerate } from '../packages/core/src/docgen';

const help = fileURLToPath(new URL('../help/', import.meta.url));
const example = readFileSync(new URL('../examples/sat3_to_col3.gdg', import.meta.url), 'utf8');
const files = [
  join(help, 'ai-reference.md'),
  ...readdirSync(join(help, 'guide'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(help, 'guide', f)),
];
let changed = 0;
for (const f of files) {
  const before = readFileSync(f, 'utf8');
  const after = regenerate(before, { example });
  if (after !== before) {
    writeFileSync(f, after);
    changed++;
    console.log(`updated ${f.slice(help.length)}`);
  }
}
console.log(`gen-help: ${changed} file${changed === 1 ? '' : 's'} updated`);
