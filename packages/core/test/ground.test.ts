import { createNodeEngine } from '@gadgetlab/engine/node';
import { describe, expect, it } from 'vitest';
import {
  buildOverlay,
  buildScene,
  factsFromText,
  getBlock,
  groundFacts,
  layoutOf,
  parseProject,
  viewOf,
  type FactBlock,
} from '../src/index';
import { COL3, example, fakeEngine } from './helpers';

const engine = createNodeEngine();

function load(text: string, name: string) {
  const project = parseProject(text);
  const block = project.byName.get(name) as FactBlock;
  const problem = getBlock(project, block.problem.name, 'problem')!;
  return { project, block, problem };
}

describe('ground facts', () => {
  it('reads plain facts from the text, without a solver call', async () => {
    const { project, block } = load(
      `${COL3}gadget g : col3 { ports { a. } facts { node(a;b). edge(a,b). node(a). } }`,
      'g',
    );
    const fake = fakeEngine({});
    const r = await groundFacts(project, block, fake);
    expect(fake.seen).toHaveLength(0);
    expect(r.status).toBe('ok');
    expect(r.facts.map((f) => [f.key, f.statements, f.derived])).toEqual([
      ['node(a)', [0, 2], false],
      ['node(b)', [0], false],
      ['edge(a,b)', [1], false],
    ]);
  });

  it('grounds rules with clingo and marks derived facts', async () => {
    const { project, block, problem } = load(
      `${COL3}gadget chain : col3 {
  params { n = 3. }
  ports { v(1). }
  facts {
    node(v(1..n)).
    edge(v(I),v(I+1)) :- I = 1..n-1.
    node(x). edge(x,v(n)).
  }
}`,
      'chain',
    );
    expect(factsFromText(problem, block)).toBeUndefined();
    const r = await groundFacts(project, block, engine);
    expect(r.status).toBe('ok');
    expect(r.viaSolver).toBe(true);
    expect(r.facts.map((f) => `${f.key}${f.derived ? ' (derived)' : ''}`)).toEqual([
      'node(x)',
      'edge(x,v(3))',
      'node(v(1)) (derived)',
      'node(v(2)) (derived)',
      'node(v(3)) (derived)',
      'edge(v(1),v(2)) (derived)',
      'edge(v(2),v(3)) (derived)',
    ]);
    const wide = await groundFacts(project, block, engine, { params: { n: 5 } });
    expect(wide.facts.filter((f) => f.pred === 'node')).toHaveLength(6);
  });

  it('substitutes parameters in facts read from the text', () => {
    const { block, problem } = load(
      `gadgetlab 1
problem sched { instance { job(elem). dur(elem, int). } witness { start(elem, int). } encoding { } }
gadget j : sched { params { d = 4. } ports { a. } facts { job(a). dur(a, d). } }`,
      'j',
    );
    expect(factsFromText(problem, block)!.map((f) => f.key)).toEqual(['job(a)', 'dur(a,4)']);
    expect(factsFromText(problem, block, { d: 7 })!.map((f) => f.key)).toEqual([
      'job(a)',
      'dur(a,7)',
    ]);
  });

  it('reports a facts block with several answer sets, or with an error', async () => {
    const two = load(`${COL3}instance i : col3 { facts { node(a). { node(b) }. } }`, 'i');
    expect((await groundFacts(two.project, two.block, engine)).status).toBe('ambiguous');
    const bad = load(
      `${COL3}instance i : col3 {\n  facts {\n    node(a).\n    node(X) :- .\n  }\n}`,
      'i',
    );
    const r = await groundFacts(bad.project, bad.block, engine);
    expect(r.status).toBe('error');
    expect(r.diagnostics[0]).toMatchObject({ severity: 'error', line: 19, block: 'i' });
  });
});

describe('scene', () => {
  it('builds the scene of or2 from the worked example', () => {
    const project = example('sat3_to_col3');
    const or2 = getBlock(project, 'or2', 'gadget')!;
    const col3 = getBlock(project, 'col3', 'problem')!;
    const scene = buildScene(
      col3,
      viewOf(col3),
      factsFromText(col3, or2)!,
      or2.ports.map((p) => p.key),
      layoutOf(or2),
    );
    expect(scene.elements.map((e) => `${e.id}${e.port ? '*' : ''}`)).toEqual([
      'a*',
      'b*',
      'out*',
      'x',
      'y',
      't*',
      'f*',
      'base*',
    ]);
    expect(scene.elements[0]).toMatchObject({ shape: 'circle', kinds: [{ fact: 'node(a)' }] });
    expect(scene.links).toHaveLength(8);
    expect(scene.links[3]).toMatchObject({
      fact: 'edge(a,x)',
      from: 'a',
      to: 'x',
      directed: false,
    });
    expect(scene.hypers).toEqual([]);
  });

  it('draws attributes, hyperedges and elements that only occur in links, and reads the layout', () => {
    const { block, problem } = load(
      `gadgetlab 1
problem p {
  instance { job(elem). dur(elem, int). tri(elem, elem, elem). prec(elem, elem). cap(int). }
  witness { first(elem). start(elem, int). before(elem, elem). }
  encoding { }
  view { attr dur(X,D) label "d=" D. }
}
instance i : p {
  facts { job(a;b). dur(a,3). tri(a,b,c). prec(b,d). cap(2). }
  layout { pos(a, 10, 20). pos(c, -5, 0). }
}`,
      'i',
    );
    const view = viewOf(problem);
    const scene = buildScene(problem, view, factsFromText(problem, block)!, [], layoutOf(block));
    const a = scene.elements.find((e) => e.id === 'a')!;
    expect(a.attrs).toEqual([{ pred: 'dur', fact: 'dur(a,3)', text: 'd=3', locked: false }]);
    expect(a.pos).toEqual({ x: 10, y: 20 });
    expect(scene.elements.map((e) => [e.id, e.kinds.length])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 0],
      ['d', 0],
    ]);
    expect(scene.elements.find((e) => e.id === 'c')!.pos).toEqual({ x: -5, y: 0 });
    expect(scene.hypers).toMatchObject([{ fact: 'tri(a,b,c)', members: ['a', 'b', 'c'] }]);
    expect(scene.links).toMatchObject([{ fact: 'prec(b,d)', directed: true }]);
    expect(scene.others).toEqual([{ fact: 'cap(2)', pred: 'cap', locked: false }]);

    const o = buildOverlay(view, ['first(a)', 'start(b,4)', 'before(a,b)', 'state(a,tt)', 'odd']);
    expect(o.vertices).toEqual({
      a: { labels: [], ring: true },
      b: { labels: ['start 4'] },
    });
    expect(o.links).toEqual([{ from: 'a', to: 'b', label: '', pred: 'before' }]);
    expect(o.rest).toEqual(['odd']);
  });

  it('paints a witness with the palette of the view', () => {
    const col3 = getBlock(example('sat3_to_col3'), 'col3', 'problem')!;
    const o = buildOverlay(viewOf(col3), ['col(a,r)', 'col(b,g)', 'state(a,tt)']);
    expect(o.vertices.a!.fill).toBe('#d9534f');
    expect(o.vertices.b!.fill).toBe('#3c9d5b');
    expect(o.rest).toEqual([]);
  });
});
