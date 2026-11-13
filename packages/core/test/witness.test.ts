import { createNodeEngine } from '@gadgetlab/engine/node';
import { describe, expect, it } from 'vitest';
import {
  computeRelation,
  explore,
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
