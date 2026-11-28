// Note markers in the reduction viewer (M25): a note inside a gadget marks the
// elements its lines produce in every placed instance of the gadget.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  getBlock,
  groundFacts,
  parseNotes,
  parseProject,
  reductionView,
  targetNoteMarkers,
} from '../src/index';

const pool = createNodePool();
afterAll(() => pool.dispose());

const TEXT = readFileSync(
  new URL('../../../examples/review_sat3_to_is.gdg', import.meta.url),
  'utf8',
).replace(
  '  facts { node(l(1..3)). edge(l(1),l(2)). edge(l(2),l(3)). edge(l(1),l(3)). }',
  '  facts {\n    node(l(1..3)).\n    %@ question #q9 (human, open): Why this edge?\n    edge(l(1),l(2)).\n    edge(l(2),l(3)). edge(l(1),l(3)).\n  }',
);

const SOURCE = [
  'var(x)',
  'clause(c(1))',
  'clause(c(2))',
  'lit(c(1),1,x,pos)',
  'lit(c(1),2,x,pos)',
  'lit(c(1),3,x,neg)',
  'lit(c(2),1,x,neg)',
  'lit(c(2),2,x,neg)',
  'lit(c(2),3,x,neg)',
];

describe('note markers in the reduction viewer (M25)', () => {
  it('marks the elements of a gadget note in every instance of the gadget', async () => {
    const p = parseProject(TEXT, 'review.gdg');
    const doc = parseNotes(p);
    expect(doc.threads.find((t) => t.id === 'q9')?.anchorLine).toBeDefined();
    const red = getBlock(p, 'sat3_to_is', 'reduction')!;
    const v = await reductionView(p, red, SOURCE, pool, { solve: false });
    const t = v.target!;
    const tri = await groundFacts(p, getBlock(p, 'tri', 'gadget')!, pool);
    const marks = targetNoteMarkers(p, doc, t.groups, t.provenance, (g) =>
      g === 'tri' ? tri.facts : undefined,
    );
    // l(1) and l(2) of each of the two triangles, and nothing else
    const marked = [...marks.keys()].map((e) => t.provenance.get(e)!.local).sort();
    expect(marked).toEqual(['l(1)', 'l(1)', 'l(2)', 'l(2)']);
    expect([...marks.values()].every((ts) => ts.map((x) => x.id).join() === 'q9')).toBe(true);
    // a collapsed instance is marked as a whole
    const first = t.groups[0]!.instance;
    const folded = targetNoteMarkers(
      p,
      doc,
      t.groups,
      t.provenance,
      (g) => (g === 'tri' ? tri.facts : undefined),
      new Set([first]),
    );
    expect(folded.has(first)).toBe(true);
    expect(folded.size).toBe(3);
  });
});
