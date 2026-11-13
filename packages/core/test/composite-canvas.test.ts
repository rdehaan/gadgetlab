// The composite canvas in core (spec §8, "Canvas for composites"): the box
// view, the flattened view, witnesses over flattened names, and the edits
// that the canvas turns into text.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  compositeView,
  EditError,
  editParts,
  flattenedFacts,
  getBlock,
  parseProject,
  rowWitnesses,
  type PartsOp,
} from '../src/index';
import { COL3, exampleText } from './helpers';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

const EXAMPLE = exampleText('sat3_to_col3');

const GADGETS = `${COL3}
gadget or2 : col3 {
  ports { a. b. out. t. f. base. }
  facts { node(a;b;out;t;f;base). }
}
`;

const edit = (text: string, ops: PartsOp[], block = 'c') => editParts(text, block, ops).text;

/** The body of a sub-block of a block, as written. */
function sub(text: string, block: string, name: string): string {
  const b = parseProject(text).byName.get(block)!;
  return b.subs.find((s) => s.name === name)?.body.trim() ?? '';
}

describe('box view', () => {
  it('draws instances with their ports, glue, exposures, and the self box', async () => {
    const p = parseProject(EXAMPLE);
    const r = await compositeView(p, getBlock(p, 'clause3', 'gadget')!, engine);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const v = r.view;
    expect(v.boxes.map((b) => [b.inst, b.gadget, b.variant, b.locked])).toEqual([
      ['o1', 'or2', 'concrete', false],
      ['o2', 'or2', 'concrete', false],
    ]);
    expect(v.boxes[0]!.ports).toEqual(['a', 'b', 'out', 't', 'f', 'base']);
    expect(v.glue).toEqual([
      { a: { inst: 'o1', port: 'out' }, b: { inst: 'o2', port: 'a' }, locked: false },
    ]);
    // three written exposures, six from the rule
    expect(
      v.expose.filter((e) => !e.locked).map((e) => `${e.from.inst}.${e.from.port}→${e.to}`),
    ).toEqual(['o1.a→in(1)', 'o1.b→in(2)', 'o2.b→in(3)']);
    expect(v.expose.filter((e) => e.locked)).toHaveLength(6);
    expect(v.self).toEqual({ ports: ['t', 'f', 'base', 'at(o2,out)'], facts: 5 });
    expect(v.ports).toEqual(['in(1)', 'in(2)', 'in(3)', 't', 'f', 'base']);
  });

  it('marks stubs with their implementation', async () => {
    const text = `${GADGETS}
gadget s : col3 stub { ports { a. b. out. t. f. base. } }
contract sc on s exact { table { empty. } }
implement s by or2.
gadget c : col3 composite { ports { t. } parts { place(s, x). place(s, y). } }`;
    const p = parseProject(text);
    const r = await compositeView(p, getBlock(p, 'c', 'gadget')!, engine);
    expect(r.status === 'ok' && r.view.boxes.map((b) => [b.variant, b.implementedBy])).toEqual([
      ['stub', 'or2'],
      ['stub', 'or2'],
    ]);
  });

  it('reports a parts block that does not ground', async () => {
    const p = parseProject(`${GADGETS}
gadget c : col3 composite { ports { t. } parts { place(nope, x). } }`);
    const r = await compositeView(p, getBlock(p, 'c', 'gadget')!, engine);
    expect(r.status).toBe('error');
  });
});

describe('flattened view and witnesses', () => {
  it('gives the flattened facts with their provenance', async () => {
    const p = parseProject(EXAMPLE);
    const r = await flattenedFacts(p, getBlock(p, 'clause3', 'gadget')!, engine);
    expect(r.status).toBe('ok');
    expect(r.facts.map((f) => f.key)).toContain('edge(at(o1,out),at(o2,x))');
    expect(r.provenance.get('at(o2,y)')).toEqual({ path: ['o2'], local: 'y' });
  });

  it('paints the witnesses of a composite row over flattened names', async () => {
    const p = parseProject(EXAMPLE);
    const g = getBlock(p, 'clause3', 'gadget')!;
    const row = [
      'state(base,bb)',
      'state(f,ff)',
      'state(t,tt)',
      'state(in(1),tt)',
      'state(in(2),ff)',
      'state(in(3),ff)',
    ];
    const r = await rowWitnesses(p, g, row, engine);
    expect(r.status).toBe('ok');
    expect(r.witnesses[0]!.some((a) => a.startsWith('col(at(o1,x),'))).toBe(true);
  });
});

describe('editParts', () => {
  const C = `${GADGETS}
gadget c : col3 composite {
  ports { t. }
  parts {
    place(or2, o1).   % the first one
    expose((O,K), K) :- O = o1, K = t.
  }
  facts { edge(at(o1,out), t). }
}
`;

  it('places an instance with a fresh name and a position', () => {
    const t = edit(C, [{ op: 'place', gadget: 'or2', at: { x: 120, y: 40 } }]);
    expect(sub(t, 'c', 'parts')).toBe(
      'place(or2, o1).   % the first one\n    expose((O,K), K) :- O = o1, K = t.\n    place(or2, o2).',
    );
    expect(sub(t, 'c', 'layout')).toBe('pos(o2,120,40).');
  });

  it('glues and unglues, without duplicates in either order', () => {
    const glued = edit(C, [
      { op: 'place', gadget: 'or2', inst: 'o2' },
      { op: 'glue', a: ['o1', 'out'], b: ['o2', 'a'] },
      { op: 'glue', a: ['o2', 'a'], b: ['o1', 'out'] },
    ]);
    expect(sub(glued, 'c', 'parts').match(/glue/g)).toHaveLength(1);
    const back = edit(glued, [{ op: 'unglue', a: ['o2', 'a'], b: ['o1', 'out'] }]);
    expect(sub(back, 'c', 'parts')).not.toContain('glue');
  });

  it('exposes a pin as a new composite port, and declares the port', () => {
    const t = edit(C, [{ op: 'expose', from: ['o1', 'a'], to: 'x' }]);
    expect(sub(t, 'c', 'parts')).toContain('expose((o1,a), x).');
    expect(sub(t, 'c', 'ports')).toBe('t. x.');
    const u = edit(t, [{ op: 'unexpose', from: ['o1', 'a'], to: 'x' }]);
    expect(sub(u, 'c', 'parts')).not.toContain('expose((o1,a)');
  });

  it('removes an instance with its glue, exposures and position, but not rule atoms', () => {
    const t = edit(C, [
      { op: 'place', gadget: 'or2', inst: 'o2', at: { x: 1, y: 2 } },
      { op: 'glue', a: ['o1', 'out'], b: ['o2', 'a'] },
      { op: 'expose', from: ['o2', 'b'], to: 'x' },
      { op: 'removeInstance', inst: 'o2' },
    ]);
    expect(sub(t, 'c', 'parts')).toBe(
      'place(or2, o1).   % the first one\n    expose((O,K), K) :- O = o1, K = t.',
    );
    expect(sub(t, 'c', 'layout')).toBe('');
  });

  it('renames an instance in parts, at/2 terms of facts, and layout; comments stay', () => {
    const t = edit(C, [
      { op: 'move', positions: [{ element: 'o1', x: 5, y: 6 }] },
      { op: 'renameInstance', from: 'o1', to: 'or_a' },
    ]);
    expect(sub(t, 'c', 'parts')).toBe(
      'place(or2,or_a).   % the first one\n    expose((O,K), K) :- O = o1, K = t.',
    );
    expect(sub(t, 'c', 'facts')).toBe('edge(at(or_a,out),t).');
    expect(sub(t, 'c', 'layout')).toBe('pos(or_a,5,6).');
  });

  it('refuses names that are taken or reserved', () => {
    expect(() => edit(C, [{ op: 'place', gadget: 'or2', inst: 'o1' }])).toThrow(EditError);
    expect(() => edit(C, [{ op: 'place', gadget: 'or2', inst: 'self' }])).toThrow(/reserved/);
    expect(() => edit(C, [{ op: 'glue', a: ['o1', 'a'], b: ['o1', 'a'] }])).toThrow(/itself/);
    expect(() => editParts(C, 'or2', [{ op: 'place', gadget: 'or2' }])).toThrow(/not a composite/);
  });

  it('changes nothing outside parts, ports and layout', () => {
    const t = edit(C, [
      { op: 'place', gadget: 'or2' },
      { op: 'glue', a: ['o1', 'out'], b: ['o2', 'a'] },
      { op: 'expose', from: ['o2', 'b'], to: 'y' },
    ]);
    const before = parseProject(C);
    const after = parseProject(t);
    for (const b of before.blocks) {
      if (b.name === 'c') continue;
      expect(
        after.byName
          .get(b.name)!
          .file.text.slice(
            after.byName.get(b.name)!.span.start,
            after.byName.get(b.name)!.span.end,
          ),
      ).toBe(b.file.text.slice(b.span.start, b.span.end));
    }
    expect(sub(t, 'c', 'facts')).toBe(sub(C, 'c', 'facts'));
  });
});
