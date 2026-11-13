import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/gadgetlab.mjs', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const example = 'examples/sat3_to_col3.gdg';
const run = (...args: string[]) =>
  spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', cwd: root });

const tmp = mkdtempSync(join(tmpdir(), 'gadgetlab-cli-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('gadgetlab CLI', () => {
  it('prints its version', () => {
    const r = run('--version');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(
      /^gadgetlab 0\.0\.0 \(format 1, clingo-wasm 0\.6\.0, clingo 5\.8\.1\)/,
    );
  });

  it('prints the relation of or2 with 21 rows (milestone 1 acceptance)', () => {
    const r = run('check', example, '--only', 'or2');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const lines = r.stdout.split('\n');
    expect(lines[0]).toBe('gadget or2: relation with 21 rows');
    expect(lines[1]).toMatch(/^ {2}a {3}b {3}out {2}t {3}f {3}base$/);
    expect(lines.slice(2, 23).every((l) => /^ {2}(tt|ff|bb) /.test(l))).toBe(true);
    expect(r.stdout).toContain(`${example}: ok (0 errors, 0 warnings)`);
  });

  it('checks the whole example and lists what is not checked yet', () => {
    const r = run('check', example);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('gadget palette: relation with 1 row\n');
    expect(r.stdout).toContain('gadget varg: relation with 2 rows\n');
    expect(r.stdout).toContain(
      'property or2_iff: not checked (properties are checked from milestone 2)',
    );
    expect(r.stdout).toContain('composite clause3: not checked');
  });

  it('reports a clingo error inside a block at the project line (milestone 1 acceptance)', () => {
    const text = readFileSync(join(root, example), 'utf8').replace(
      'edge(x,y). edge(x,out)',
      'edge(x,y). edge(x out)',
    );
    const file = join(tmp, 'broken.gdg');
    writeFileSync(file, text);
    const line = text.split('\n').findIndex((l) => l.includes('edge(x out)')) + 1;
    const col = text.split('\n')[line - 1]!.indexOf('out)') + 1;
    const r = run('check', file, '--only', 'or2');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(`${file}:${line}:${col}: error: syntax error`);
    expect(r.stdout).toContain('gadget or2: error');
    expect(r.stdout).toMatch(/FAILED \(\d+ errors?, 0 warnings\)/);
  });

  it('reports lint errors with their code and exits 1', () => {
    const file = join(tmp, 'lint.gdg');
    writeFileSync(
      file,
      readFileSync(join(root, example), 'utf8').replace('edge(a,x).', 'edge(a,x,y).'),
    );
    const r = run('check', file);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/lint\.gdg:63:5: error\[L05\]: `edge\(a,x,y\)` has 3 argument\(s\)/);
    expect(r.stdout).toContain('gadget or2: blocked');
  });

  it('prints JSON with --json', () => {
    const r = run('check', example, '--json', '--only', 'or2');
    expect(r.status).toBe(0);
    const j = JSON.parse(r.stdout) as {
      format: number;
      clingo: string;
      ok: boolean;
      objects: {
        name: string;
        status: string;
        relation: { rows: string[][]; columns: unknown[]; table: string[][][] };
      }[];
    };
    expect(j).toMatchObject({ format: 1, clingo: '5.8.1', ok: true });
    expect(j.objects).toHaveLength(1);
    expect(j.objects[0]!).toMatchObject({ name: 'or2', status: 'ok' });
    expect(j.objects[0]!.relation.rows).toHaveLength(21);
    expect(j.objects[0]!.relation.columns).toHaveLength(6);
  });

  it('exits 2 on usage errors and unreadable files', () => {
    expect(run('check').status).toBe(2);
    expect(run('check', example, '--frob').status).toBe(2);
    expect(run('check', example, '--only', 'nope').status).toBe(2);
    const r = run('check', 'examples/does-not-exist.gdg');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('cannot read examples/does-not-exist.gdg');
  });
});
