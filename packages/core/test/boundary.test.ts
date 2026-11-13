import { describe, expect, it } from 'vitest';
import type { AspEngine, SolveRequest } from '@gadgetlab/engine/api';
import { isSatisfiable } from '../src/index';

/** A scripted engine: core is testable without clingo. */
function fakeEngine(answer: 'sat' | 'unsat'): AspEngine & { seen: SolveRequest[] } {
  const seen: SolveRequest[] = [];
  return {
    version: 'fake',
    seen,
    async solve(req) {
      seen.push(req);
      return {
        status: answer,
        models: answer === 'sat' ? [[]] : [],
        exhausted: true,
        diagnostics: [],
        stats: { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 },
      };
    },
  };
}

describe('engine injection', () => {
  it('runs core logic against an injected engine', async () => {
    const engine = fakeEngine('unsat');
    expect(await isSatisfiable(engine, 'a. :- a.')).toBe('unsat');
    expect(engine.seen).toEqual([{ program: 'a. :- a.', models: 1 }]);
  });
});
