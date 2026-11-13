import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { createNodeEngine, createNodePool } from '../src/node';
import { CLINGO_VERSION, CLINGO_WASM_VERSION, parseDiagnostics, toOptions } from '../src/index';
import { createRequire } from 'node:module';

/** Pigeonhole: h+1 pigeons, h holes. Unsatisfiable, and hard for large h. */
const php = (h: number) =>
  `p(1..${h + 1}). h(1..${h}). 1 { in(P,H) : h(H) } 1 :- p(P). :- in(P,H), in(Q,H), P < Q.`;
const LONG = php(12); // minutes of solving
const MODERATE = php(9); // about a second

const sorted = (models: string[][]) => models.map((m) => [...m].sort().join(' ')).sort();

const engine = createNodeEngine();
afterAll(() => engine.dispose());

describe('ClingoEngine', () => {
  it('reports the pinned versions, which match the solver and the package', async () => {
    const pkg = createRequire(import.meta.url)('clingo-wasm/package.json') as { version: string };
    expect(pkg.version).toBe(CLINGO_WASM_VERSION);
    expect(engine.version).toBe(`clingo-wasm ${CLINGO_WASM_VERSION} / clingo ${CLINGO_VERSION}`);
    const { default: clingo } = await import('clingo-wasm');
    const raw = (await clingo.run('a.', 1)) as { Solver: string };
    expect(raw.Solver).toBe(`clingo version ${CLINGO_VERSION}`);
    await clingo.restart();
  });

  it('solves a program and returns its model', async () => {
    const r = await engine.solve({ program: 'a. b :- a.' });
    expect(r.status).toBe('sat');
    expect(sorted(r.models)).toEqual(['a b']);
    expect(r.exhausted).toBe(true);
    expect(r.stats.atoms).toBeGreaterThan(0);
    expect(r.stats.rules).toBe(2);
  });

  it('enumerates all models with models: 0', async () => {
    const r = await engine.solve({ program: '{a;b;c}.', models: 0 });
    expect(r.models).toHaveLength(8);
    expect(r.exhausted).toBe(true);
  });

  it('reports exhausted: false when more models exist', async () => {
    const r = await engine.solve({ program: '{a;b;c}.', models: 3 });
    expect(r.models).toHaveLength(3);
    expect(r.exhausted).toBe(false);
  });

  it('reports unsat', async () => {
    const r = await engine.solve({ program: 'a. :- a.' });
    expect(r.status).toBe('unsat');
    expect(r.models).toEqual([]);
    expect(r.exhausted).toBe(true);
  });

  it('projects onto the shown atoms', async () => {
    const program = '{a;b}. c :- a. #show a/0. #show c/0.';
    const plain = await engine.solve({ program, models: 0 });
    const projected = await engine.solve({ program, models: 0, project: true });
    expect(plain.models).toHaveLength(4);
    expect(sorted(projected.models)).toEqual(['', 'a c']);
  });

  it('computes brave and cautious consequences', async () => {
    const program = '{a;b;c}. :- a. b :- not c. #show a/0. #show b/0. #show c/0.';
    const brave = await engine.solve({ program, models: 0, enumMode: 'brave' });
    const cautious = await engine.solve({ program, models: 0, enumMode: 'cautious' });
    expect(sorted(brave.models)).toEqual(['b c']);
    expect(sorted(cautious.models)).toEqual(['']);
    expect(brave.exhausted).toBe(true);
  });

  it('passes constants with -c', async () => {
    const r = await engine.solve({ program: 'p(1..n).', consts: { n: 3 } });
    expect(sorted(r.models)).toEqual(['p(1) p(2) p(3)']);
  });

  it('rejects malformed constants without calling clingo', async () => {
    const r = await engine.solve({ program: 'a.', consts: { 'n=1 --x': 3 } });
    expect(r.status).toBe('error');
  });

  it('gives reproducible random models for a fixed seed', async () => {
    const program = '{ x(1..30) }.';
    const runs = await Promise.all(
      [7, 7, 8].map((seed) => engine.solve({ program, randomise: { seed } })),
    );
    expect(runs[0]!.models).toEqual(runs[1]!.models);
    expect(toOptions({ program, randomise: { seed: 7 } })).toEqual([
      '--stats',
      '--rand-freq=1',
      '--sign-def=rnd',
      '--seed=7',
    ]);
  });

  it('reports a syntax error at its line and column', async () => {
    const r = await engine.solve({ program: 'a :- b.\nfoo(X :- .' });
    expect(r.status).toBe('error');
    expect(r.diagnostics).toEqual([
      expect.objectContaining({ severity: 'error', line: 2, col: 7, endLine: 2, endCol: 9 }),
    ]);
  });

  it('reports clingo info messages as diagnostics of a successful solve', async () => {
    const r = await engine.solve({ program: 'a :- b.' });
    expect(r.status).toBe('sat');
    expect(r.diagnostics).toEqual([
      expect.objectContaining({ severity: 'info', line: 1, col: 6, message: expect.stringContaining('b') }),
    ]);
  });

  it('times out a long solve with status unknown, and recovers', async () => {
    const t0 = performance.now();
    const r = await engine.solve({ program: LONG, timeoutMs: 300 });
    expect(r.status).toBe('unknown');
    expect(r.exhausted).toBe(false);
    expect(performance.now() - t0).toBeLessThan(3000);
    const after = await engine.solve({ program: 'a.' });
    expect(after.status).toBe('sat');
  });

  it('cancels a long solve through an AbortSignal, and recovers', async () => {
    const ctrl = new AbortController();
    const pending = engine.solve({ program: LONG }, ctrl.signal);
    setTimeout(() => ctrl.abort(), 200);
    const r = await pending;
    expect(r.status).toBe('unknown');
    const after = await engine.solve({ program: 'b.' });
    expect(sorted(after.models)).toEqual(['b']);
  });

  it('does not start a request whose signal is already aborted', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const restarts = engine.restarts;
    const r = await engine.solve({ program: LONG }, ctrl.signal);
    expect(r.status).toBe('unknown');
    expect(engine.restarts).toBe(restarts);
  });

  it('serves concurrent requests on one engine one at a time, in order', async () => {
    const rs = await Promise.all(['a.', 'b.', 'c.'].map((program) => engine.solve({ program })));
    expect(rs.map((r) => r.models[0]![0])).toEqual(['a', 'b', 'c']);
  });
});

describe('EnginePool', () => {
  it('sizes itself from the hardware threads, between 1 and 4', async () => {
    const { defaultPoolSize } = await import('../src/pool');
    expect([1, 2, 3, 5, 16].map(defaultPoolSize)).toEqual([1, 1, 2, 4, 4]);
  });

  it('runs four solves concurrently on four distinct engines', async () => {
    const pool = createNodePool(4);
    try {
      await pool.init();
      const single = await pool.submit({ program: MODERATE });
      const serialMs = single.endedAt - single.startedAt;
      const t0 = performance.now();
      const runs = await Promise.all([0, 1, 2, 3].map(() => pool.submit({ program: MODERATE })));
      const wallMs = performance.now() - t0;
      expect(runs.every((r) => r.result.status === 'unsat')).toBe(true);
      expect(new Set(runs.map((r) => r.engine)).size).toBe(4);
      // all four were running at the same moment
      const latestStart = Math.max(...runs.map((r) => r.startedAt));
      const earliestEnd = Math.min(...runs.map((r) => r.endedAt));
      expect(latestStart).toBeLessThan(earliestEnd);
      expect(wallMs).toBeLessThan(2.5 * serialMs);
    } finally {
      await pool.dispose();
    }
  });

  it('cancels one job without disturbing the others', async () => {
    const pool = createNodePool(2);
    try {
      await pool.init();
      const ctrl = new AbortController();
      const long = pool.submit({ program: LONG }, { signal: ctrl.signal });
      const short = pool.submit({ program: 'x.' });
      expect((await short).result.status).toBe('sat');
      await new Promise((r) => setTimeout(r, 100)); // let the long job start solving
      ctrl.abort();
      const l = await long;
      expect(l.result.status).toBe('unknown');
      expect(pool.restarts).toBe(1);
      expect((await pool.solve({ program: 'y.' })).status).toBe('sat');
    } finally {
      await pool.dispose();
    }
  });

  it('drops a cancelled job that is still queued, and runs higher priorities first', async () => {
    const pool = createNodePool(1);
    try {
      await pool.init();
      const blocker = new AbortController();
      const first = pool.submit({ program: LONG }, { signal: blocker.signal });
      const order: string[] = [];
      const queuedCancel = new AbortController();
      const dropped = pool.submit({ program: 'd.' }, { signal: queuedCancel.signal });
      const low = pool.submit({ program: 'low.' }).then((r) => order.push('low') && r);
      const high = pool
        .submit({ program: 'high.' }, { priority: 10 })
        .then((r) => order.push('high') && r);
      expect(pool.queuedCount).toBe(3);
      queuedCancel.abort();
      const d = await dropped;
      expect(d.engine).toBe(-1);
      expect(d.result.status).toBe('unknown');
      await new Promise((r) => setTimeout(r, 100)); // let the blocker start solving
      blocker.abort();
      await Promise.all([first, low, high]);
      expect(order).toEqual(['high', 'low']);
      expect(pool.restarts).toBe(1);
    } finally {
      await pool.dispose();
    }
  });
});

describe('agreement with native clingo', () => {
  let native = false;
  try {
    execFileSync('clingo', ['--version'], { stdio: 'ignore' });
    native = true;
  } catch {
    // native clingo is optional (it is not installed in CI)
  }

  it.runIf(native)('enumerates the same models as native clingo', async () => {
    const program = 'n(1..4). { in(X) : n(X) }. :- in(X), in(X+1). #show in/1.';
    // clingo's exit code encodes the result (10 = satisfiable), so it is not checked
    const out = spawnSync('clingo', ['--outf=2', '0', '-'], { input: program }).stdout.toString();
    const nativeModels = (JSON.parse(out) as { Call: { Witnesses: { Value: string[] }[] }[] }).Call[0]!
      .Witnesses.map((w) => w.Value);
    const r = await engine.solve({ program, models: 0 });
    expect(sorted(r.models)).toEqual(sorted(nativeModels));
  });
});

describe('parseDiagnostics', () => {
  it('parses positioned, multi-line and global messages', () => {
    const text =
      '-:2:7-9: error: syntax error, unexpected :-\n\n' +
      '-:1:1-3:4: info: atom does not occur in any rule head:\n  b\n\n' +
      '*** ERROR: (clingo): parsing failed';
    expect(parseDiagnostics(text, 'error')).toEqual([
      { severity: 'error', message: 'syntax error, unexpected :-', line: 2, col: 7, endLine: 2, endCol: 9 },
      { severity: 'info', message: 'atom does not occur in any rule head: b', line: 1, col: 1, endLine: 3, endCol: 4 },
    ]);
    expect(parseDiagnostics('*** ERROR: (clingo): something broke', 'error')).toEqual([
      { severity: 'error', message: 'something broke' },
    ]);
    expect(parseDiagnostics('', 'info')).toEqual([]);
  });
});
