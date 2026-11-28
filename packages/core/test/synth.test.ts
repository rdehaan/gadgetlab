// Gadget synthesis (milestone 17): the synthesis block, and the search that
// rediscovers the worked example's variable and OR gadgets, minimal within
// their schemas, from a property or an exact contract.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  checkProject,
  getBlock,
  lint,
  parseProject,
  synthesise,
  type SynthProgress,
} from '../src/index';
import { COL3 } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

const PALETTE = 'edge(t,f). edge(f,base). edge(t,base).';
const VARG = `
synthesis varg_search : col3 {
  ports { pos. neg. t. f. base. }
  fixed { node(pos;neg;t;f;base). ${PALETTE} }
  inner 0..1.
  use edge.
}
property varg_goal on varg_search {
  forall A, B in {tt, ff, bb}:
    sat(state(pos,A), state(neg,B)) <-> ((A = tt & B = ff) | (A = ff & B = tt)).
}
`;
const OR2 = `
synthesis or2_search : col3 {
  ports { a. b. out. t. f. base. }
  fixed { node(a;b;out;t;f;base). ${PALETTE} }
  inner 0..2.
  use edge.
}
property or2_goal on or2_search {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
`;

const project = (text: string) => {
  const p = parseProject(text, 'p.gdg');
  expect(p.diagnostics).toEqual([]);
  expect(lint(p).filter((d) => d.severity === 'error')).toEqual([]);
  return p;
};
const run = (text: string, name: string, opts = {}) => {
  const p = project(text);
  return synthesise(p, getBlock(p, name, 'synthesis')!, pool, opts);
};

describe('the synthesis block', () => {
  it('reads its statements, with small defaults', () => {
    const p = project(`${COL3}${OR2}`);
    const s = getBlock(p, 'or2_search', 'synthesis')!;
    expect(s).toMatchObject({
      inner: { min: 0, max: 2 },
      ints: { lo: 0, hi: 2 },
      maxFacts: 8,
      order: ['elements', 'facts'],
    });
    expect(s.use.map((u) => u.name)).toEqual(['edge']);
    expect(s.ports.map((x) => x.key)).toEqual(['a', 'b', 'out', 't', 'f', 'base']);
    const q = project(
      `${COL3}${OR2.replace('use edge.', 'use edge.\n  minimise facts, elements.\n  facts 6.\n  ints 1..3.')}`,
    );
    expect(getBlock(q, 'or2_search', 'synthesis')).toMatchObject({
      order: ['facts', 'elements'],
      maxFacts: 6,
      ints: { lo: 1, hi: 3 },
    });
  });

  it('rejects malformed statements', () => {
    const errs = (line: string) =>
      parseProject(
        `${COL3}${OR2.replace('use edge.', `use edge.\n  ${line}`)}`,
        'p.gdg',
      ).diagnostics.map((d) => d.message);
    const inner = parseProject(`${COL3}${OR2.replace('inner 0..2.', 'inner 3..1.')}`, 'p.gdg');
    expect(inner.diagnostics[0]!.message).toMatch(/A <= B/);
    expect(errs('minimise speed.')[0]).toMatch(/minimise elements, facts/);
    expect(errs('use node.')[0]).toMatch(/given twice/);
    expect(errs('search harder.')[0]).toMatch(/unexpected statement/);
  });

  it('L19: unknown predicates, no target, targets the search cannot use', () => {
    const codes = (text: string) =>
      lint(parseProject(text, 'p.gdg'))
        .filter((d) => d.code === 'L19')
        .map((d) => d.message);
    expect(codes(`${COL3}${OR2.replace('use edge.', 'use wire.')}`)[0]).toMatch(
      /not an instance predicate/,
    );
    expect(codes(`${COL3}${OR2.slice(0, OR2.indexOf('property'))}`)[0]).toMatch(/has no target/);
    const swept = `${COL3}${OR2}property sw on or2_search for w in 1..2 { sat(state(a,tt)). }\n`;
    expect(codes(swept).some((m) => /sweep/.test(m))).toBe(true);
  });

  it('check leaves synthesis blocks and their targets to an explicit run', async () => {
    const r = await checkProject(project(`${COL3}${OR2}`), pool, { tests: false });
    expect(r.objects.map((o) => [o.name, o.status])).toEqual([
      ['or2_search', 'not-checked'],
      ['or2_goal', 'not-checked'],
    ]);
    expect(r.ok).toBe(true);
  });
});

describe('the search', () => {
  it('rediscovers the variable gadget from its property', async () => {
    const r = await run(`${COL3}${VARG}`, 'varg_search');
    expect(r.status, r.message).toBe('found');
    expect(r.mode).toBe('learning');
    expect(r.gadget).toMatchObject({ inner: 0, added: 3 });
    expect(r.gadget!.facts.filter((f) => f.startsWith('edge'))).toEqual([
      'edge(f,base)',
      'edge(neg,base)',
      'edge(pos,base)',
      'edge(pos,neg)',
      'edge(t,base)',
      'edge(t,f)',
    ]);
  }, 60_000);

  it('rediscovers an OR gadget, minimal within the schema, and the result checks', async () => {
    const progress: SynthProgress[] = [];
    const r = await run(`${COL3}${OR2}`, 'or2_search', {
      onProgress: (p: SynthProgress) => progress.push(p),
    });
    expect(r.status, r.message).toBe('found');
    expect(r.gadget).toMatchObject({ inner: 2, added: 5, elements: 8 });
    expect(r.message).toMatch(/the smallest within the schema/);
    expect(progress.length).toBeGreaterThan(5);
    // the gadget, inserted into the project with the property on it, is Verified
    const text = `${COL3}${r.gadget!.text}\nproperty or2_check on or2_search_found {\n  forall A, B in {tt, ff}:\n    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).\n}\n`;
    const c = await checkProject(parseProject(text, 'p.gdg'), pool, { tests: false });
    expect(c.objects.find((o) => o.name === 'or2_check')!.status).toBe('verified');
  }, 120_000);

  it('says none when the schema is too small', async () => {
    const r = await run(`${COL3}${OR2.replace('inner 0..2.', 'inner 0..1.')}`, 'or2_search');
    expect(r.status, r.message).toBe('none');
    expect(r.message).toMatch(/no gadget within the schema/);
  }, 120_000);

  it('meets an exact contract', async () => {
    const text = `${COL3}${VARG.slice(0, VARG.indexOf('property'))}
contract varg_rows on varg_search exact {
  table {
    state(base,bb) state(f,ff) state(neg,ff) state(pos,tt) state(t,tt).
    state(base,bb) state(f,ff) state(neg,tt) state(pos,ff) state(t,tt).
  }
}
`;
    const r = await run(text, 'varg_search');
    expect(r.status, r.message).toBe('found');
    expect(r.gadget).toMatchObject({ inner: 0, added: 3 });
  }, 60_000);

  it('falls back to one candidate at a time for an encoding it cannot copy', async () => {
    const col2 = `gadgetlab 1
problem col2 {
  sorts    { color = {r, g}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). }
  encoding {
    col(N,r) ; col(N,g) :- node(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
}
synthesis eq_search : col2 {
  ports { a. b. }
  fixed { node(a;b). }
  inner 0..1.
  use edge.
}
property eq_goal on eq_search {
  forall A, B in {r, g}: sat(col(a,A), col(b,B)) <-> A = B.
}
`;
    const r = await run(col2, 'eq_search');
    expect(r.status, r.message).toBe('found');
    expect(r.mode).toBe('enumeration');
    expect(r.gadget).toMatchObject({ inner: 1, added: 2 });
  }, 60_000);

  it('stops when cancelled', async () => {
    const c = new AbortController();
    c.abort();
    const r = await run(`${COL3}${OR2}`, 'or2_search', { signal: c.signal });
    expect(r.status).toBe('unknown');
    expect(r.message).toMatch(/cancelled/);
  });
});
