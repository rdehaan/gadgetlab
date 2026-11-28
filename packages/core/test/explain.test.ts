// Explanations of unrealisable interface states (M20): a minimal set of the
// gadget's facts that rules a row out.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import { explainQuery, explainRow, parseProject, satLiterals, type Gadget } from '../src/index';
import { example, exampleText } from './helpers';

const engine = createNodePool();
afterAll(() => engine.dispose());

const project = example('sat3_to_col3');
const or2 = project.byName.get('or2') as Gadget;
const row = (a: string, b: string, out: string) => [
  `state(a,${a})`,
  `state(b,${b})`,
  'state(base,bb)',
  'state(f,ff)',
  `state(out,${out})`,
  'state(t,tt)',
];

describe('explainRow', () => {
  it('finds the facts that rule out "false or false is true"', async () => {
    const r = await explainRow(project, or2, row('ff', 'ff', 'tt'), engine);
    expect(r.status).toBe('explained');
    // the five edges of the OR core; the palette's triangle is not needed
    expect(r.facts.filter((f) => f.startsWith('edge('))).toEqual([
      'edge(a,x)',
      'edge(b,y)',
      'edge(x,y)',
      'edge(x,out)',
      'edge(y,out)',
    ]);
    expect(r.elements.sort()).toEqual(['a', 'b', 'out', 'x', 'y']);
    expect(r.total).toBe(16);
    expect(r.message).toContain('10 of the 16 facts');
  }, 60_000);

  it('says when a row is realisable', async () => {
    const r = await explainRow(project, or2, row('tt', 'ff', 'tt'), engine);
    expect(r.status).toBe('realisable');
  }, 60_000);

  it('says when the encoding alone rules a row out', async () => {
    // no colouring gives the port t a state other than tt
    const r = await explainRow(
      project,
      or2,
      [...row('tt', 'ff', 'tt').filter((a) => a !== 'state(t,tt)'), 'state(t,ff)'],
      engine,
    );
    expect(r.status).toBe('explained');
    expect(r.facts.filter((f) => f.startsWith('edge('))).toEqual([]);
  }, 60_000);

  it('explains a false sat query of a broken gadget', async () => {
    const broken = parseProject(
      exampleText('sat3_to_col3').replace('edge(y,out).', 'edge(y,out). edge(a,out).'),
      'broken.gdg',
    );
    const q = 'sat(state(a,tt), state(b,ff), state(out,tt))';
    expect(satLiterals(q)).toEqual(['state(a,tt)', 'state(b,ff)', 'state(out,tt)']);
    const r = await explainQuery(broken, broken.byName.get('or2') as Gadget, q, engine);
    expect(r.status).toBe('explained');
    expect(r.facts.filter((f) => f.startsWith('edge('))).toEqual(['edge(a,out)']);
    expect(r.message).toContain('rule this query out');
  }, 60_000);
});
