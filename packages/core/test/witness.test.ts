import { createNodeEngine } from '@gadgetlab/engine/node';
import { describe, expect, it } from 'vitest';
import {
  computeRelation,
  explore,
  exploreFacts,
  getBlock,
  instanceWitnesses,
  parseProject,
  rowWitnesses,
  type Instance,
} from '../src/index';
import { COL3, example } from './helpers';

const engine = createNodeEngine();
const project = example('sat3_to_col3');
const or2 = getBlock(project, 'or2', 'gadget')!;

describe('witnesses of a relation row', () => {
  it('finds witnesses whose interface is exactly the row', async () => {
    const rel = (await computeRelation(project, or2, engine)).relation!;
    let total = 0;
    for (const row of rel.rows) {
      const r = await rowWitnesses(project, or2, row, engine);
      expect(r.status).toBe('ok');
      expect(r.complete).toBe(true);
      total += r.witnesses.length;
      for (const w of r.witnesses) {
        expect(w).toHaveLength(8);
        expect(w.every((a) => a.startsWith('col('))).toBe(true);
      }
    }
    // every proper 3-colouring of or2 belongs to exactly one row
    const all = await engine.solve({
      program: `c(r;g;b). ${or2.subs.find((s) => s.name === 'facts')!.body}
        1 { col(N,C) : c(C) } 1 :- node(N). :- edge(X,Y), col(X,C), col(Y,C).`,
      models: 0,
    });
    expect(total).toBe(all.models.length);
  });

  it('respects the count and reports an unrealisable row', async () => {
    const rel = (await computeRelation(project, or2, engine)).relation!;
    const few = await rowWitnesses(project, or2, rel.rows[0]!, engine, { count: 1 });
    expect(few.witnesses).toHaveLength(1);
    const none = await rowWitnesses(project, or2, ['state(a,tt)'], engine);
    expect(none.status).toBe('none');
    await expect(rowWitnesses(project, or2, ['state(a,tt). x'], engine)).rejects.toThrow(
      /ground atom/,
    );
  });
});

describe('instances', () => {
  const p = parseProject(`${COL3}
instance tri : col3 { facts { node(a;b;c). edge(a,b). edge(b,c). edge(a,c). } }
instance k4 : col3 { facts { node(a;b;c;d). edge(a,b;a,c;a,d;b,c;b,d;c,d). } }`);

  it('solves an instance with the full encoding', async () => {
    const tri = await instanceWitnesses(p, p.byName.get('tri') as Instance, engine);
    expect(tri.status).toBe('ok');
    expect(tri.witnesses).toHaveLength(6);
    expect(tri.complete).toBe(true);
    expect((await instanceWitnesses(p, p.byName.get('k4') as Instance, engine)).status).toBe(
      'none',
    );
  });

  it('explores an instance under pins', async () => {
    const r = await explore(p, p.byName.get('tri') as Instance, [{ atom: 'col(a,r)' }], engine);
    expect(r.status).toBe('ok');
    expect(r.forced).toEqual(['col(a,r)']);
    expect(r.possible).toEqual(['col(a,r)', 'col(b,b)', 'col(b,g)', 'col(c,b)', 'col(c,g)']);
  });
});

describe('explore mode on a gadget', () => {
  it('shows possible and forced values', async () => {
    const free = await explore(project, or2, [], engine);
    expect(free.status).toBe('ok');
    expect(free.forced).toEqual(['state(base,bb)', 'state(f,ff)', 'state(t,tt)']);
    expect(free.possible).toContain('state(out,ff)');
    // both inputs false force the output to false or base, never true
    const pinned = await explore(
      project,
      or2,
      [{ atom: 'state(a,ff)' }, { atom: 'state(b,ff)' }],
      engine,
    );
    expect(pinned.possible).not.toContain('state(out,tt)');
    expect(pinned.possible).toContain('state(out,ff)');
    // pinning a colour and excluding another
    const two = await explore(
      project,
      or2,
      [{ atom: 'col(t,r)' }, { atom: 'col(f,g)' }, { atom: 'col(a,b)', negated: true }],
      engine,
    );
    expect(two.forced).toEqual(expect.arrayContaining(['col(t,r)', 'col(f,g)', 'col(base,b)']));
    expect(two.possible).not.toContain('col(a,b)');
  });

  it('reports pins that cannot be met', async () => {
    const r = await explore(
      project,
      or2,
      [{ atom: 'state(a,ff)' }, { atom: 'state(b,ff)' }, { atom: 'state(out,tt)' }],
      engine,
    );
    expect(r.status).toBe('unsat');
    await expect(explore(project, or2, [{ atom: 'a :- b' }], engine)).rejects.toThrow();
  });
});

describe('explore mode on a composite', () => {
  const clause3 = getBlock(project, 'clause3', 'gadget')!;

  it('explores the flattened facts, over flattened names', async () => {
    const free = await explore(project, clause3, [], engine);
    expect(free.status).toBe('ok');
    expect(free.forced).toEqual(
      expect.arrayContaining(['state(base,bb)', 'state(f,ff)', 'state(t,tt)']),
    );
    expect(free.possible.some((a) => a.startsWith('col(at(o1,x),'))).toBe(true);
    // three false inputs cannot be: the clause gadget forces a true input
    const allFalse = ['state(in(1),ff)', 'state(in(2),ff)', 'state(in(3),ff)'];
    const none = await explore(
      project,
      clause3,
      allFalse.map((atom) => ({ atom })),
      engine,
    );
    expect(none.status).toBe('unsat');
    // with two inputs false, the third is forced to be true or base
    const two = await explore(
      project,
      clause3,
      allFalse.slice(0, 2).map((atom) => ({ atom })),
      engine,
    );
    expect(two.status).toBe('ok');
    expect(two.possible).not.toContain('state(in(3),ff)');
    // a pin on an inner element of a child
    const inner = await explore(project, clause3, [{ atom: 'col(at(o2,out),r)' }], engine);
    expect(inner.forced).toContain('col(at(o2,out),r)');
    expect(inner.forced).toContain('col(t,r)');
  });

  it('refuses a stub', async () => {
    const p = parseProject(`${COL3}
gadget s : col3 stub { ports { t. } }`);
    const r = await explore(p, getBlock(p, 's', 'gadget')!, [], engine);
    expect(r.status).toBe('error');
  });
});

describe('explore mode on ground facts', () => {
  const col3 = getBlock(project, 'col3', 'problem')!;
  const tri = ['node(a)', 'node(b)', 'node(c)', 'edge(a,b)', 'edge(b,c)', 'edge(a,c)'];

  it('gives possible and forced witness atoms under pins', async () => {
    const r = await exploreFacts(col3, tri, [{ atom: 'col(a,r)' }], engine);
    expect(r.status).toBe('ok');
    expect(r.forced).toEqual(['col(a,r)']);
    expect(r.possible).toEqual(['col(a,r)', 'col(b,b)', 'col(b,g)', 'col(c,b)', 'col(c,g)']);
    const two = await exploreFacts(col3, tri, [{ atom: 'col(a,r)' }, { atom: 'col(b,g)' }], engine);
    expect(two.forced).toEqual(['col(a,r)', 'col(b,g)', 'col(c,b)']);
  });

  it('reports a no-instance and pins that cannot be met as unsat', async () => {
    const k4 = [...tri, 'node(d)', 'edge(a,d)', 'edge(b,d)', 'edge(c,d)'];
    expect((await exploreFacts(col3, k4, [], engine)).status).toBe('unsat');
    const r = await exploreFacts(col3, tri, [{ atom: 'col(a,r)' }, { atom: 'col(b,r)' }], engine);
    expect(r.status).toBe('unsat');
  });

  it('refuses a quantified problem', async () => {
    const q = example('qcnf2_to_colext2');
    const problem = q.blocks.find((b) => b.kind === 'problem' && b.name === 'colext2');
    expect(problem?.kind).toBe('problem');
    if (problem?.kind !== 'problem') return;
    const r = await exploreFacts(problem, [], [], engine);
    expect(r.status).toBe('error');
    expect(r.message).toContain('quantified');
  });
});
