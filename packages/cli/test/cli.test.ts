import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_JSON_SCHEMA, validateJson } from '@gadgetlab/core';

const bin = fileURLToPath(new URL('../bin/gadgetlab.mjs', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const example = 'examples/sat3_to_col3.gdg';
const fixture = 'packages/core/test/fixtures/or2_functional.gdg';
const stubs = 'packages/core/test/fixtures/stub_workflow.gdg';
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
      'contract or2_spec: Verified (exact; 6 rows realisable, 6 rows allowed)',
    );
    expect(r.stdout).toContain('reduction sat3_to_col3: not checked');
  });

  it('verifies clause3 and clause3_iff in both modes, 25 rows each (milestone 5 acceptance)', () => {
    const r = run('check', example, '--only', 'clause3_iff');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('property clause3_iff: Verified\n');
    expect(r.stdout).toContain('  abstract side: Verified (8 queries');
    expect(r.stdout).toContain('  concrete side: Verified (8 queries');
    const c = run('check', example, '--only', 'clause3');
    expect(c.stdout).toContain(
      'composite clause3: Verified (abstract and concrete relations agree, 25 rows each)\n  abstract relation: 25 rows\n  concrete relation: 25 rows\n',
    );
  });

  it('prints a refinement failure with the rows that differ (milestone 5 acceptance)', () => {
    const text = readFileSync(join(root, example), 'utf8').replace(
      '    edge(t,f). edge(f,base). edge(t,base).\n    edge(at(o2,out), f)',
      '    edge(at(o2,out), f)',
    );
    const file = join(tmp, 'no_triangle.gdg');
    writeFileSync(file, text);
    const r = run('check', file, '--only', 'clause3');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(
      'composite clause3: Refuted (refinement fails: 0 rows only in the abstract relation, 25 only in the concrete relation)',
    );
    expect(r.stdout).toContain('  only in the concrete relation: 25 rows');
  });

  it('runs the stub workflow: stubs, implement, refinement', () => {
    const r = run('check', stubs);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('stub or2s: relation with 21 rows (its exact contract)');
    expect(r.stdout).toContain('contract or2s_spec: ok (exact; defines stub `or2s`)');
    expect(r.stdout).toContain(
      'implement or2s by or2: Verified (exact; 21 rows realisable, 21 rows allowed)',
    );
    expect(r.stdout).toContain('property clause3s_iff: Verified\n');
  });

  it('verifies varg_bool and or2_iff (milestone 2 acceptance)', () => {
    const v = run('check', example, '--only', 'varg_bool');
    expect(v.status).toBe(0);
    expect(v.stdout).toContain(
      'property varg_bool: Verified (9 queries: 9 from the table, 0 solver calls)',
    );
    const o = run('check', example, '--only', 'or2_iff');
    expect(o.status).toBe(0);
    expect(o.stdout).toContain(
      'property or2_iff: Verified (4 queries: 4 from the table, 0 solver calls)',
    );
  });

  it('refutes the functional-OR contract with a two-row diff (milestone 2 acceptance)', () => {
    const r = run('check', fixture, '--only', 'or2_functional');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(
      [
        'contract or2_functional: Refuted (exact; 6 rows realisable, 4 rows allowed)',
        '  realisable but not allowed: 2 rows',
        '    a   b   out  t   f   base',
        '    ff  tt  ff   tt  ff  bb',
        '    tt  ff  ff   tt  ff  bb',
      ].join('\n'),
    );
    expect(r.stdout).toContain('FAILED (0 errors, 0 warnings)');
  });

  it('prints a refuted property with its falsifying binding', () => {
    const file = join(tmp, 'refuted.gdg');
    writeFileSync(
      file,
      readFileSync(join(root, example), 'utf8').replace(
        '<-> (A = tt | B = tt).',
        '<-> (A = tt & B = tt).',
      ),
    );
    const r = run('check', file, '--only', 'or2_iff');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(
      [
        'property or2_iff: Refuted (2 queries: 2 from the table, 0 solver calls)',
        '  falsified at A = tt, B = ff:',
        '    sat(state(a,tt), state(b,ff), state(out,tt)) is true',
        '      witness: state(a,tt) state(b,ff) state(base,bb) state(f,ff) state(out,tt) state(t,tt)',
      ].join('\n'),
    );
  });

  it('exports a check as .lp files with their clingo commands', () => {
    const out = join(tmp, 'export');
    const r = run('export', example, 'or2_spec', '--out', out);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(
      `${join(out, 'or2_spec.1.lp')}\n  clingo or2_spec.1.lp -n 0 --project`,
    );
    expect(r.stdout).toContain('contract or2_spec: Verified; 2 files written');
    expect(readFileSync(join(out, 'or2_spec.2.lp'), 'utf8')).toContain(
      '% expected: SATISFIABLE, 6 models',
    );
    expect(run('export', example, 'small', '--out', out).status).toBe(1); // tests run from milestone 6
    expect(run('export', example).status).toBe(2);
    expect(run('export', example, 'nope').status).toBe(2);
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

  it('prints property and contract results in JSON', () => {
    const r = run('check', fixture, '--json');
    const j = JSON.parse(r.stdout) as {
      ok: boolean;
      objects: { name: string; status: string; fingerprint: string; contract: unknown }[];
    };
    expect(j.ok).toBe(false);
    const c = j.objects.find((o) => o.name === 'or2_functional')!;
    expect(c.status).toBe('refuted');
    expect(c.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(c.contract).toMatchObject({ mode: 'exact', realised: 6, allowed: 4 });
    expect(JSON.stringify(c)).not.toContain('calls');
    const p = JSON.parse(run('check', example, '--json', '--only', 'or2_iff').stdout) as {
      objects: { bindings: { params: object; status: string; stats: object }[] }[];
    };
    expect(p.objects[0]!.bindings).toMatchObject([
      {
        params: {},
        status: 'verified',
        stats: { queries: 4, lookups: 4, solverCalls: 0, tableRows: 21 },
      },
    ]);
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

  it('writes JSON that matches the documented schema', () => {
    for (const f of [example, fixture, stubs, 'packages/core/test/fixtures/summary.gdg']) {
      const r = run('check', f, '--json');
      const out = JSON.parse(r.stdout) as unknown;
      expect(validateJson(CLI_JSON_SCHEMA, out)).toEqual([]);
    }
  });
});
