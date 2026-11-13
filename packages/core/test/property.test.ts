// Property evaluation (spec §4) with the real solver.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import { evaluateProperty, getBlock, parseProject, type Limits, type Project } from '../src/index';
import { COL3, example } from './helpers';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

const OR2 = `gadget or2 : col3 {
  ports { a. b. out. t. f. base. }
  facts {
    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).
  }
}
`;

const CHAIN = `gadget chain : col3 {
  params { w = 2. }
  ports { t. f. base. }
  facts {
    node(t;f;base). edge(t,f). edge(f,base). edge(t,base).
    node(v(1..w)). edge(v(K),v(K+1)) :- K = 1..w-1.
  }
}
`;

function project(blocks: string): Project {
  const p = parseProject(COL3 + OR2 + CHAIN + blocks);
  expect(p.diagnostics).toEqual([]);
  return p;
}

async function check(p: Project, name: string, limits: Partial<Limits> = {}) {
  return evaluateProperty(p, getBlock(p, name, 'property')!, engine, { limits });
}

/** Checks one property written over or2 or chain. */
async function prop(
  formula: string,
  opts: { on?: string; head?: string; limits?: Partial<Limits> } = {},
) {
  const p = project(`property p on ${opts.on ?? 'or2'}${opts.head ?? ''} { ${formula} }`);
  return check(p, 'p', opts.limits);
}

describe('properties of the worked example (milestone 2 acceptance)', () => {
  it('varg_bool and or2_iff are Verified, answered from the relation table', async () => {
    const p = example('sat3_to_col3');
    for (const name of ['varg_bool', 'or2_iff']) {
      const r = await check(p, name);
      expect(r.status, name).toBe('verified');
      expect(r.bindings).toHaveLength(1);
      expect(r.bindings[0]!.stats.solverCalls).toBe(0);
      expect(r.bindings[0]!.stats.lookups).toBe(r.bindings[0]!.stats.queries);
    }
  });
});

describe('evaluateProperty', () => {
  it('refutes a false claim and reports the falsifying binding, queries and witnesses', async () => {
    // or2 is not a functional OR: with a = tt, b = ff the output can be false
    const r = await prop(
      'forall A, B in {tt, ff}: sat(state(a,A), state(b,B), state(out,ff)) <-> (A = ff & B = ff).',
    );
    expect(r.status).toBe('refuted');
    const cex = r.bindings[0]!.counterexample!;
    expect(cex.binding).toEqual([
      { variable: 'A', value: 'tt' },
      { variable: 'B', value: 'ff' },
    ]);
    expect(cex.queries).toEqual([
      {
        query: 'sat(state(a,tt), state(b,ff), state(out,ff))',
        value: true,
        via: 'table',
        witness: [
          'state(a,tt)',
          'state(b,ff)',
          'state(base,bb)',
          'state(f,ff)',
          'state(out,ff)',
          'state(t,tt)',
        ],
      },
    ]);
  });

  it('evaluates forced as the conjunction of !sat(not Li)', async () => {
    expect((await prop('forced(state(t,tt), state(f,ff), not state(t,ff)).')).status).toBe(
      'verified',
    );
    const r = await prop('forced(state(t,tt), state(out,tt)).');
    expect(r.status).toBe('refuted');
    const q = r.bindings[0]!.counterexample!.queries[0]!;
    expect(q).toMatchObject({ query: 'forced(state(t,tt), state(out,tt))', value: false });
    expect(q.witness).not.toContain('state(out,tt)');
  });

  it('answers queries over witness atoms with one solver call each, with a witness', async () => {
    const r = await prop('exists C in color: sat(col(t,C), state(a,tt)) & forced(col(t,C)).');
    // forced(col(t,C)) is false for every C: colours are symmetric
    expect(r.status).toBe('refuted');
    const ok = await prop('forall C in color: sat(col(t,C), col(a,C)).');
    expect(ok.status).toBe('verified');
    expect(ok.bindings[0]!.stats).toMatchObject({ queries: 3, lookups: 0, solverCalls: 3 });
    const solved = await prop('sat(col(x,_), not col(y,r), state(a,tt)).');
    expect(solved.status).toBe('verified');
  });

  it('passes literals that are not atoms to clingo, with bindings substituted', async () => {
    const r = await prop('forall K in 1..3: sat(#count { N : col(N,r), node(N) } >= K).');
    expect(r.status).toBe('verified'); // a, b, out and one palette node can all be red
    const r4 = await prop('sat(#count { N : col(N,r), node(N) } >= 5).');
    expect(r4.status).toBe('refuted');
  });

  it('memoises queries by their ground text', async () => {
    const r = await prop(
      'forall A in {tt, tt, ff}: sat(state(a,A)) & sat(state(a,A)) & sat(col(t,r)).',
    );
    expect(r.status).toBe('verified');
    expect(r.bindings[0]!.stats).toMatchObject({ queries: 3, solverCalls: 1 });
  });

  it('applies the assuming block to the relation and to queries', async () => {
    const without = await prop('!sat(state(a,bb)).');
    expect(without.status).toBe('refuted');
    const r = await prop(
      'assuming { :- state(a,bb). } !sat(state(a,bb)) & forall C in color: !sat(col(a,C), col(base,C)).',
    );
    expect(r.status).toBe('verified');
    expect(r.bindings[0]!.stats.tableRows).toBe(14);
  });

  it('gives Unknown when the solver-call limit is reached', async () => {
    const r = await prop('forall C in color: sat(col(t,C)).', { limits: { propertyCalls: 2 } });
    expect(r.status).toBe('unknown');
    expect(r.message).toMatch(/more than 2 solver calls/);
  });

  it('falls back to solver calls when the relation exceeds the table limit', async () => {
    const p = example('sat3_to_col3');
    const r = await check(p, 'or2_iff', { tableRows: 5 });
    expect(r.status).toBe('verified');
    expect(r.bindings[0]!.stats).toMatchObject({ queries: 4, lookups: 0, solverCalls: 4 });
  });

  it('sweeps parameters with a for clause and reports each binding', async () => {
    const r = await prop('sat(col(v(w),r), col(t,r)) & w <= 2.', {
      on: 'chain',
      head: ' for w in 1..3',
    });
    expect(r.status).toBe('refuted');
    expect(r.bindings.map((b) => [b.params, b.status])).toEqual([
      [{ w: 1 }, 'verified'],
      [{ w: 2 }, 'verified'],
      [{ w: 3 }, 'refuted'],
    ]);
    // the relation is computed per parameter tuple
    expect(r.bindings.map((b) => b.calls[0]!.request.consts)).toEqual([
      { w: 1 },
      { w: 2 },
      { w: 3 },
    ]);
  });

  it('uses parameter defaults without a for clause', async () => {
    expect(
      (await prop('w = 2 & sat(col(v(2),g)) & !sat(col(v(3),g)).', { on: 'chain' })).status,
    ).toBe('verified');
  });

  it('leaves qsat to milestone 7', async () => {
    const r = await prop('qsat(state(a,tt)).');
    expect(r.status).toBe('not-checked');
    expect(r.message).toMatch(/milestone 7/);
  });

  it('reports clingo errors in a query', async () => {
    const r = await prop('sat(col(t,r) :- x).');
    expect(r.status).toBe('error');
    expect(r.diagnostics.some((d) => d.severity === 'error' && d.source === 'clingo')).toBe(true);
  });

  it('reports evaluation errors', async () => {
    const r = await prop('forall A in {tt}: A + 1 = 2.');
    expect(r.status).toBe('error');
    expect(r.message).toMatch(/needs integers/);
  });
});
