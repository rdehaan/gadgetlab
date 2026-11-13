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

  it('qsat on a problem without quantified blocks is sat', async () => {
    const r = await prop('qsat(state(a,tt)) & !qsat(state(a,tt), state(a,ff)).');
    expect(r.status).toBe('verified');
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

// The quantified reading (spec §7): colext2 asks whether every 2-colouring of
// the `pre` vertices extends to a proper 3-colouring.
const COLEXT2 = `gadgetlab 1
problem colext2 {
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). pre(elem). }
  witness  { col(elem, color). }
  forall   { 1 { col(N,r); col(N,g) } 1 :- pre(N). }
  check    {
    1 { col(N,C) : color(C) } 1 :- node(N), not pre(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  observe  {
    state(P,tt) :- port(P), col(P,C), col(t,C).
    state(P,ff) :- port(P), col(P,C), col(f,C).
    state(P,bb) :- port(P), col(P,C), col(base,C).
  }
}
% u0 is adjacent to f and base, so it has the colour of t. The universal
% player colours u0 and a, so a is tt or not as that player likes.
gadget free : colext2 {
  ports { a. t. f. base. }
  facts {
    node(a;u0;t;f;base). pre(a;u0).
    edge(t,f). edge(f,base). edge(t,base). edge(u0,f). edge(u0,base).
  }
}
% here a is adjacent to f and base as well: it must get the colour of u0
gadget tied : colext2 {
  ports { a. t. f. base. }
  facts {
    node(a;u0;t;f;base). pre(a;u0).
    edge(t,f). edge(f,base). edge(t,base). edge(u0,f). edge(u0,base).
    edge(a,f). edge(a,base).
  }
}
gadget wrap : colext2 composite {
  ports { a. t. f. base. }
  parts {
    place(tied, x).
    expose((x,K), K) :- K = (a;t;f;base).
  }
  mode concrete.
}
gadget hole : colext2 stub { ports { a. } }
contract hole_c on hole exact { table { state(a,tt). } }
`;

describe('qsat: the quantified reading (spec §7)', () => {
  const q = (text: string) => {
    const p = parseProject(COLEXT2 + text);
    expect(p.diagnostics).toEqual([]);
    return p;
  };

  it('differs from sat where the universal player decides', async () => {
    const p = q(`
      property flat on free { sat(state(a,tt)) & sat(state(a,ff)) & sat(state(a,bb)). }
      property quant on free { qsat() & !qsat(state(a,tt)) & !qsat(state(a,ff)). }
      property either on free { qsat(not state(a,bb)). }
    `);
    for (const name of ['flat', 'quant', 'either']) {
      const r = await check(p, name);
      expect(r.status, `${name}: ${r.message}`).toBe('verified');
    }
    const r = await check(p, 'quant');
    expect(r.bindings[0]!.stats.solverCalls).toBeGreaterThan(0);
    // the calls of the quantified decisions are kept for check export
    expect(r.bindings[0]!.calls.some((c) => c.label.startsWith('qsat()'))).toBe(true);
  });

  it('refutes qsat() where a colouring of the pre vertices does not extend', async () => {
    const p = q(`
      property flat on tied { sat() & forced(state(a,tt)). }
      property quant on tied { qsat(). }
    `);
    expect((await check(p, 'flat')).status).toBe('verified');
    const r = await check(p, 'quant');
    expect(r.status).toBe('refuted');
    expect(r.bindings[0]!.counterexample!.queries).toEqual([
      { query: 'qsat()', value: false, via: 'solver' },
    ]);
  });

  it('applies assuming to the check', async () => {
    const p = q(`
      property dodge on free { assuming { :- state(a,ff). } qsat(). }
      property quant on free { assuming { :- not state(a,tt). } qsat(). }
    `);
    // when a differs from u0, the check can still give it the colour of base
    expect((await check(p, 'dodge')).status).toBe('verified');
    // but the universal player can always colour a unlike u0, that is, unlike t
    expect((await check(p, 'quant')).status).toBe('refuted');
  });

  it('uses the flattened facts of a composite', async () => {
    const p = q(`property quant on wrap { !qsat() & sat(). }`);
    const r = await check(p, 'quant');
    expect(r.status, r.message).toBe('verified');
  });

  it('cannot be answered on a stub', async () => {
    const p = q(`property quant on hole { qsat(). }`);
    const r = await check(p, 'quant');
    expect(r.status).toBe('error');
    expect(r.message).toMatch(/`qsat` needs the facts/);
  });

  it('a budget overrun yields Unknown', async () => {
    const p = q(`property quant on free { qsat(). }`);
    const r = await check(p, 'quant', { quantifiedCalls: 2 });
    expect(r.status).toBe('unknown');
    expect(r.message).toMatch(/more than 2 solver calls \(the limit for a quantified decision\)/);
    expect((await check(p, 'quant', { quantifiedCalls: 50 })).status).toBe('verified');
  });
});
