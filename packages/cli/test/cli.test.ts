import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/gadgetlab.mjs', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });

describe('gadgetlab CLI', () => {
  it('prints its version', () => {
    const r = run('--version');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^gadgetlab 0\.0\.0 \(format 1, clingo-wasm 0\.6\.0, clingo 5\.8\.1\)/);
  });

  it('reports that check is not implemented yet', () => {
    const r = run('check', 'examples/x.gdg');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('milestone 1');
  });
});
