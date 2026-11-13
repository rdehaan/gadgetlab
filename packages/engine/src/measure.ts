// Overhead measurement shared by the Node bench and the browser playground.
import type { ClingoEngine } from './clingo-engine';
import type { EnginePool } from './pool';

export interface OverheadReport {
  calls: number;
  poolSize: number;
  /** Creating an engine and loading the wasm module, ms. */
  startMs: number;
  /** Sequential trivial solves (`a.`) on one engine, ms per call. */
  trivial: { median: number; p95: number; mean: number };
  /** Sequential small enumerations (`{a;b;c;d}.`, 16 models) on one engine. */
  enumerate: { median: number; p95: number; mean: number };
  /** Trivial solves spread over the pool: calls per second. */
  poolCallsPerSecond: number;
  /** Cancelling a running solve, then completing a trivial one, ms. */
  restartMs: number;
}

function summarise(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { median: at(0.5), p95: at(0.95), mean: s.reduce((a, b) => a + b, 0) / s.length };
}

async function timeCalls(engine: ClingoEngine, program: string, models: number, n: number) {
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    const r = await engine.solve({ program, models });
    times.push(performance.now() - t);
    if (r.status !== 'sat') throw new Error(`unexpected status ${r.status}`);
  }
  return summarise(times);
}

export async function measureOverhead(opts: {
  createEngine: () => ClingoEngine;
  createPool: (n: number) => EnginePool;
  poolSize: number;
  calls: number;
}): Promise<OverheadReport> {
  const { calls, poolSize } = opts;
  let t = performance.now();
  const engine = opts.createEngine();
  await engine.init();
  const startMs = performance.now() - t;

  await timeCalls(engine, 'a.', 1, 20); // warm up
  const trivial = await timeCalls(engine, 'a.', 1, calls);
  const enumerate = await timeCalls(engine, '{a;b;c;d}.', 0, calls);

  const ctrl = new AbortController();
  const long = engine.solve(
    { program: 'p(1..13). h(1..12). 1 { in(P,H) : h(H) } 1 :- p(P). :- in(P,H), in(Q,H), P < Q.' },
    ctrl.signal,
  );
  await new Promise((r) => setTimeout(r, 50));
  t = performance.now();
  ctrl.abort();
  await long;
  await engine.solve({ program: 'a.' });
  const restartMs = performance.now() - t;
  await engine.dispose();

  const pool = opts.createPool(poolSize);
  await pool.init();
  t = performance.now();
  await Promise.all(Array.from({ length: calls }, () => pool.solve({ program: 'a.' })));
  const poolCallsPerSecond = calls / ((performance.now() - t) / 1000);
  await pool.dispose();

  return { calls, poolSize, startMs, trivial, enumerate, poolCallsPerSecond, restartMs };
}

export function formatReport(r: OverheadReport, where: string): string {
  const f = (x: number) => x.toFixed(2);
  return [
    `GadgetLab engine overhead — ${where}`,
    `  engine start (worker + wasm):      ${f(r.startMs)} ms`,
    `  trivial solve, ${r.calls} calls:        median ${f(r.trivial.median)} ms, p95 ${f(r.trivial.p95)} ms, mean ${f(r.trivial.mean)} ms`,
    `  enumerate 16 models, ${r.calls} calls:  median ${f(r.enumerate.median)} ms, p95 ${f(r.enumerate.p95)} ms, mean ${f(r.enumerate.mean)} ms`,
    `  pool of ${r.poolSize}, trivial solves:        ${r.poolCallsPerSecond.toFixed(0)} calls/s`,
    `  cancel + restart + next solve:     ${f(r.restartMs)} ms`,
  ].join('\n');
}
