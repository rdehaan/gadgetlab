import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_JSON_SCHEMA, validateJson } from '@gadgetlab/core';

const bin = fileURLToPath(new URL('../bin/gadgetlab.mjs', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const example = 'examples/sat3_to_col3.gdg';
const fixture = 'packages/core/test/fixtures/or2_functional.gdg';
const stubs = 'packages/core/test/fixtures/stub_workflow.gdg';
const budget = 'packages/core/test/fixtures/budget.gdg';
const qdnf2 = 'packages/core/test/fixtures/qdnf2.gdg';
const tmp = mkdtempSync(join(tmpdir(), 'gadgetlab-cli-'));
// the result cache (M24) lives in the test's own directory
const runIn = (cache: string, ...args: string[]) =>
  spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    cwd: root,
    env: { ...process.env, GADGETLAB_CACHE_DIR: join(tmp, cache) },
  });
const run = (...args: string[]) => runIn('cache', ...args);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** The worked example with a smaller sample, for the tests that edit it. */
const smaller = readFileSync(join(root, example), 'utf8').replace(
  'sample 2000 seed 1.',
  'sample 60 seed 1.',
);

describe('gadgetlab CLI', () => {
  it('prints its version', () => {
    const r = run('--version');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(
      /^gadgetlab 0\.1\.0 \(format 1, clingo-wasm 0\.6\.0, clingo 5\.8\.1\)/,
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

  it('checks the whole example; --no-tests leaves its test out', () => {
    const r = run('check', example, '--no-tests');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('gadget palette: relation with 1 row\n');
    expect(r.stdout).toContain('gadget varg: relation with 2 rows\n');
    expect(r.stdout).toContain(
      'contract or2_spec: Verified (exact; 6 rows realisable, 6 rows allowed)',
    );
    expect(r.stdout).toContain('reduction sat3_to_col3: ok (checked by its tests: small, tiny)');
    expect(r.stdout).toContain(
      'test small: not checked (not run: tests were left out of this check)',
    );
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
    expect(run('export', example, 'sat3_to_col3', '--out', out).status).toBe(1); // nothing to export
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
    for (const f of [fixture, stubs, 'packages/core/test/fixtures/summary.gdg', budget]) {
      const r = run('check', f, '--json');
      const out = JSON.parse(r.stdout) as unknown;
      expect(validateJson(CLI_JSON_SCHEMA, out)).toEqual([]);
    }
    const r = run('check', example, '--json', '--no-tests');
    expect(validateJson(CLI_JSON_SCHEMA, JSON.parse(r.stdout) as unknown)).toEqual([]);
  });

  it('passes the worked example\u2019s test in mode both, with its four witness maps (milestone 6 acceptance)', () => {
    const r = run('check', example, '--only', 'small');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('test small: Tested (2000 instances)');
    expect(r.stdout).toContain('no counterexample');
    expect(r.stdout).toContain(
      'target 2000 yes, 0 no (concrete and abstract); 0 failing, 0 timed out',
    );
    const maps = /witness maps: (.*)/.exec(r.stdout)![1]!;
    for (const name of [
      'forward concrete',
      'forward abstract',
      'backward concrete',
      'backward abstract',
    ])
      expect(maps).toMatch(new RegExp(`${name} (\\d+)/\\1`));
    expect(r.stdout).toContain('largest target: 27 elements, 75 facts');
  }, 600_000);

  it('prints a counterexample when one edge of or2 is deleted (milestone 6 acceptance)', () => {
    const file = join(tmp, 'no_edge.gdg');
    writeFileSync(file, smaller.replace('edge(x,y). ', ''));
    const r = run('check', file, '--only', 'small');
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/test small: Refuted \(\d+ failing instances? of 60: /);
    expect(r.stdout).toContain('backward map not a solution');
    expect(r.stdout).toMatch(/ {2}instance \d+: clause\(c\(1\)\)\. /);
    expect(r.stdout).toMatch(/ {6}derived: /);
  }, 60_000);

  it('reports a swapped forward abstract map as not extendable (milestone 6 acceptance)', () => {
    const file = join(tmp, 'swapped.gdg');
    writeFileSync(
      file,
      smaller
        .replace('st(v(X), state(pos,tt)) :- true(X).', 'st(v(X), state(pos,ff)) :- true(X).')
        .replace(
          'st(v(X), state(pos,ff)) :- var(X), not true(X).',
          'st(v(X), state(pos,tt)) :- var(X), not true(X).',
        ),
    );
    const r = run('check', file, '--only', 'small', '--json');
    expect(r.status).toBe(1);
    const j = JSON.parse(r.stdout) as {
      objects: {
        status: string;
        test: {
          summary: { kinds: Record<string, number>; maps: Record<string, { failed: number }> };
          rows: {
            outcome: string;
            failures: { kind: string; level: string; derived: string[] }[];
          }[];
        };
      }[];
    };
    expect(validateJson(CLI_JSON_SCHEMA, j)).toEqual([]);
    const o = j.objects[0]!;
    expect(o.status).toBe('refuted');
    expect(Object.keys(o.test.summary.kinds)).toEqual(['forward-not-extendable']);
    expect(o.test.summary.maps['forward abstract']!.failed).toBeGreaterThan(0);
    expect(o.test.summary.maps['forward concrete']!.failed).toBe(0);
    expect(o.test.rows[0]!.failures[0]).toMatchObject({
      kind: 'forward-not-extendable',
      level: 'abstract',
    });
    expect(o.test.rows[0]!.failures[0]!.derived.some((a) => a.startsWith('st(v('))).toBe(true);
  }, 60_000);

  it('prints a test of a reduction with a budget, and exports it', () => {
    const r = run('check', budget);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('reduction pick_to_cover: ok (checked by its tests: all, named)');
    expect(r.stdout).toContain('test all: Tested (32 instances)');
    expect(r.stdout).toContain(
      'instances: 32 (all there are); source 20 yes, 12 no; target 20 yes, 12 no',
    );
    const out = join(tmp, 'export-test');
    const e = run('export', budget, 'named', '--out', out);
    expect(e.status).toBe(0);
    expect(e.stdout).toContain('test named: Tested');
    expect(readFileSync(join(out, 'named.1.lp'), 'utf8')).toContain(
      'instance 1: decide the source instance',
    );
  });

  it('decides qdnf2 on the hand-checked instances (milestone 7 acceptance)', () => {
    const r = run('decide', qdnf2);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const answers = Object.fromEntries(
      r.stdout
        .split('\n')
        .map((l) => /^instance (\w+) : qdnf2: (yes|no)-instance \(quantified solver/.exec(l))
        .filter((m) => m !== null)
        .map((m) => [m[1], m[2]]),
    );
    // the answers worked out by hand in the comments of the fixture
    expect(answers).toEqual({
      empty: 'no',
      empty_term: 'yes',
      one_e: 'yes',
      one_a: 'no',
      taut_a: 'yes',
      contradiction: 'no',
      order_matters: 'no',
      e_covers: 'yes',
      needs_x: 'yes',
      two_a: 'no',
      two_e: 'yes',
      a_blocks: 'no',
    });
    expect(r.stdout).toContain('a winning choice of the first `exists` block: true(x1) true(x2)');
  });

  it('decide: a budget overrun is Unknown and exits 1; --json; plain problems', () => {
    const u = run('decide', qdnf2, 'two_e', '--calls', '1');
    expect(u.status).toBe(1);
    expect(u.stdout).toContain(
      'instance two_e : qdnf2: Unknown: more than 1 solver calls (the limit for a quantified decision)',
    );
    const j = run('decide', qdnf2, 'needs_x', 'one_a', '--json');
    expect(j.status).toBe(0);
    expect(JSON.parse(j.stdout).instances).toMatchObject([
      {
        name: 'needs_x',
        problem: 'qdnf2',
        quantified: true,
        answer: 'yes',
        move: { quantifier: 'exists', atoms: ['true(x)'] },
        shortcut: true,
      },
      { name: 'one_a', quantified: true, answer: 'no' },
    ]);
    const p = run('decide', budget);
    expect(p.status).toBe(0);
    expect(p.stdout).toContain('instance two_of_three : pick: yes-instance');
    expect(p.stdout).toContain('instance too_many : pick: no-instance');
    expect(run('decide', qdnf2, 'nope').status).toBe(2);
    expect(run('decide').status).toBe(2);
  });

  it('passes the test of qcnf2_to_colext2 in concrete mode (milestone 7 acceptance)', () => {
    const r = run('check', 'examples/qcnf2_to_colext2.gdg');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(
      'test small: Tested (300 instances) (69 yes, 231 no; no counterexample)',
    );
    expect(r.stdout).toContain('source 69 yes, 231 no; target 69 yes, 231 no (concrete)');
    expect(r.stdout).toContain('composite clause3: Verified');
  });

  it('lists review notes, as text and as JSON, and stamps a hand-off (M19)', () => {
    const review = 'examples/review_sat3_to_is.gdg';
    const r = run('notes', review);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('revision 3');
    expect(r.stdout).toContain('S5: (<=) An independent set');
    expect(r.stdout).toMatch(/#q4 question \(ai, open\) on tiny: /);
    const j = JSON.parse(run('notes', review, '--json').stdout) as {
      revision: number;
      threads: { id: string; waitingFor: string; status?: string }[];
      checked: { round: number };
    };
    expect(j.revision).toBe(3);
    expect(j.checked.round).toBe(2);
    expect(j.threads.find((t) => t.id === 'q4')).toMatchObject({
      waitingFor: 'human',
      status: 'open',
    });
    const file = join(tmp, 'review.gdg');
    writeFileSync(file, readFileSync(join(root, review), 'utf8'));
    const s = run(
      'notes',
      file,
      '--stamp',
      '--round',
      'Answered #q4.',
      '--author',
      'human',
      '--no-tests',
    );
    expect(s.status).toBe(0);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('%@ round 4 (human): Answered #q4.');
    expect(text).toMatch(/%@ checked 4: sat3=none:[0-9a-f]{8} indset=none:[0-9a-f]{8} tri=ok:/);
    // M25: --round alone adds the round line, without a check and without a stamp
    const a = run('notes', file, '--round', 'Answered #q4 and added a test.');
    expect(a.status).toBe(0);
    expect(a.stdout).toContain('round 5 (ai) added');
    expect(readFileSync(file, 'utf8')).toContain('%@ round 5 (ai): Answered #q4 and added a test.');
    expect(run('notes', file, '--round', 'x', '--prompt').status).toBe(2);
    // --check: the status of each sketch step; the reduction counts by its test, left out here
    const c = run('notes', review, '--check', '--no-tests');
    expect(c.status).toBe(0);
    expect(c.stdout).toContain('implemented by tri, tri_at_most_one: verified');
    expect(c.stdout).toContain('implemented by sat3_to_is: not checked yet (by the tests tiny)');
    const cj = JSON.parse(run('notes', review, '--check', '--no-tests', '--json').stdout) as {
      sketch: { step: string; status: string }[];
    };
    expect(cj.sketch.map((s) => s.status)).toEqual([
      'verified',
      'not-run',
      'not-run',
      'not-run',
      'not-run',
    ]);
  }, 60_000);

  it("takes the author's hand-off from the downloads folder (M25)", () => {
    const dir = join(tmp, 'take');
    const downloads = join(dir, 'Downloads');
    mkdirSync(downloads, { recursive: true });
    const file = join(dir, 'review.gdg');
    const text = readFileSync(join(root, 'examples/review_sat3_to_is.gdg'), 'utf8');
    writeFileSync(file, text);
    utimesSync(file, 1_000, 1_000);
    const take = (...args: string[]) =>
      spawnSync(process.execPath, [bin, 'take', file, ...args], {
        encoding: 'utf8',
        cwd: root,
        env: { ...process.env, GADGETLAB_DOWNLOADS: downloads },
      });
    // nothing downloaded yet
    expect(take().status).toBe(1);
    // an old download (older than the project file) and another project's file are ignored
    writeFileSync(join(downloads, 'review.gdg'), text.replace('Answered #q1', 'stale'));
    utimesSync(join(downloads, 'review.gdg'), 500, 500);
    writeFileSync(join(downloads, 'other.gdg'), text);
    expect(take().stdout).toContain('no copy of review.gdg newer than the project file');
    // the author's hand-off, as Firefox names a second download
    const handed = text
      .replace('%@ checked 2:', '%@ round 4 (human): Answered #q4.\n%@ checked 2:')
      .replace('\ntest tiny on', '\n%@ reply #q4 (human): Yes, add it.\ntest tiny on');
    writeFileSync(join(downloads, 'review(1).gdg'), handed);
    const r = take('--json');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const j = JSON.parse(r.stdout) as {
      status: string;
      from: string;
      revision: number;
      diff: string;
      rounds: { n: number }[];
    };
    expect(j.status).toBe('taken');
    expect(j.from).toContain('review(1).gdg');
    expect(j.revision).toBe(4);
    expect(j.diff).toContain('+ %@ reply #q4 (human): Yes, add it.');
    expect(readFileSync(file, 'utf8')).toBe(handed);
    expect(readFileSync(`${file}.bak`, 'utf8')).toBe(text);
    // taken: the download is now older than the project file
    expect(take().status).toBe(1);
    // a version with fewer rounds is refused unless forced
    const older = join(dir, 'older.gdg');
    writeFileSync(older, text);
    const o = take('--from', older);
    expect(o.status).toBe(1);
    expect(o.stdout).toContain('older than the current round 4');
    expect(take('--from', older, '--force').status).toBe(0);
  }, 60_000);

  it('prepares a folder for Claude Code (M25)', () => {
    const dir = join(tmp, 'init');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), '# My reductions\n\nKeep proofs short.\n');
    const r = run('init', dir);
    expect(r.status).toBe(0);
    const claude = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(claude).toMatch(/^# My reductions\n\nKeep proofs short\.\n\n<!-- gadgetlab:begin/);
    expect(claude).toContain(`node ${bin}`);
    expect(claude).toContain(join(root, 'help', 'ai-reference.md'));
    const skill = readFileSync(join(dir, '.claude/skills/gdg-review/SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: gdg-review\ndescription: /);
    expect(skill).not.toContain('{{');
    // a second run replaces the section and keeps the skill
    const again = run('init', dir);
    expect(again.stdout).toContain('updated the GadgetLab section');
    expect(again.stdout).toContain('kept');
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(claude);
  });

  it('explains a false query by the facts that rule it out (M20)', () => {
    const r = run(
      'explain',
      example,
      'or2',
      '--query',
      'sat(state(a,ff), state(b,ff), state(out,tt))',
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('explain or2: explained (13 of the 16 facts');
    expect(r.stdout).toContain('edge(x,out). edge(y,out).');
    const t = run('explain', example, 'or2', '--query', 'sat(state(a,tt), state(out,tt))');
    expect(t.status).toBe(1);
    expect(t.stdout).toContain('realisable');
    expect(run('explain', example, 'or2').status).toBe(2);
  }, 60_000);

  it('answers an unchanged check from the disk cache, and not with --no-cache (M24)', () => {
    const file = join(tmp, 'cached.gdg');
    writeFileSync(file, readFileSync(join(root, fixture), 'utf8'));
    const first = runIn('cache-m24', 'check', file, '--no-tests');
    expect(first.stdout).not.toContain('from the cache');
    const second = runIn('cache-m24', 'check', file, '--no-tests');
    expect(second.status).toBe(first.status);
    expect(second.stdout).toMatch(/\d+ results? from the cache of unchanged checks/);
    // the same report, apart from the cache line
    const strip = (t: string) =>
      t
        .split('\n')
        .filter((l) => !l.includes('from the cache'))
        .join('\n');
    expect(strip(second.stdout)).toBe(strip(first.stdout));
    expect(runIn('cache-m24', 'check', file, '--no-tests', '--no-cache').stdout).not.toContain(
      'from the cache',
    );
  }, 60_000);
});
