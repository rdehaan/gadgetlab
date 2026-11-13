import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '../src/node';

// A test of a reduction makes very many calls on one AbortSignal. The pool
// must not leave a listener behind per call: with thousands of listeners,
// removing one becomes slow, and the run time grows quadratically.
describe('EnginePool and long-lived signals', () => {
  const pool = createNodePool(2);
  afterAll(() => pool.dispose());

  it('leaves no abort listener behind once a job has run', async () => {
    const controller = new AbortController();
    let live = 0;
    const { signal } = controller;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = ((...args: Parameters<typeof add>) => {
      live++;
      return add(...args);
    }) as typeof signal.addEventListener;
    signal.removeEventListener = ((...args: Parameters<typeof remove>) => {
      live--;
      return remove(...args);
    }) as typeof signal.removeEventListener;
    const results = await Promise.all(
      Array.from({ length: 40 }, () => pool.solve({ program: 'a.' }, signal)),
    );
    expect(results.every((r) => r.status === 'sat')).toBe(true);
    expect(live).toBe(0);
  });

  it('still drops a queued job when its signal fires', async () => {
    const controller = new AbortController();
    const slow = '#const n = 26. { p(1..n) }. :- #count { X : p(X) } != n, #sum { X : p(X) } = 0.';
    const jobs = Array.from({ length: 6 }, () =>
      pool.solve({ program: slow, models: 0 }, controller.signal),
    );
    controller.abort();
    const results = await Promise.all(jobs);
    expect(results.every((r) => r.status === 'unknown')).toBe(true);
  });
});
