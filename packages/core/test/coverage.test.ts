// Coverage of a test (M20): which rules of the reduction fired on the family,
// and which rows of each placed gadget's relation some image used.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  composeContext,
  coverageGaps,
  parseProject,
  probesOf,
  runTest,
  type Test,
} from '../src/index';
import { exampleText } from './helpers';

const engine = createNodePool();
afterAll(() => engine.dispose());

describe('probesOf', () => {
  it('watches rules with a body, on one line, without comments', () => {
    const p = parseProject(exampleText('sat3_to_is'), 'is.gdg');
    const red = p.byName.get('sat3_to_is')!;
    const rules = red.subs.find((s) => s.name === 'rules')!;
    const { probes, lines } = probesOf(rules);
    expect(probes.map((x) => x.text)).toEqual([
      'place(tri, c(C)) :- clause(C)',
      'out(edge(at(c(C),l(I)), at(c(D),l(J)))) :- lit(C,I,X,pos), lit(D,J,X,neg)',
      'out(k(M)) :- M = #count { C : clause(C) }',
    ]);
    expect(lines).toContain('gl_fired(2) :- lit(C,I,X,pos), lit(D,J,X,neg).');
    expect(probes[0]!.line).toBe(
      p.files[0]!.text.slice(0, p.files[0]!.text.indexOf('place(tri')).split('\n').length,
    );
  });
});

describe('test coverage', () => {
  it('finds a rule that never fired and relation rows that no image used', async () => {
    const text = exampleText('sat3_to_is').replace(
      '    out(k(M)) :- M = #count { C : clause(C) }.\n  }\n  % The corners',
      '    out(k(M)) :- M = #count { C : clause(C) }.\n    out(edge(at(c(C),l(1)), at(c(C),l(1)))) :- clause(C), var(C).\n  }\n  % The corners',
    );
    const p = parseProject(text, 'is.gdg');
    const r = await runTest(p.byName.get('tiny') as Test, composeContext(p, engine), {
      concurrency: engine.size,
    });
    expect(r.status).toBe('tested');
    const c = r.coverage!;
    const rules = c.rules.find((b) => b.block === 'rules')!;
    expect(rules.runs).toBe(64);
    expect(rules.rules.map((x) => x.fired)).toEqual([64, 62, 64, 0]);
    // the triangle's row with no corner taken is never part of a solution of size m
    const tri = c.rows!.find((x) => x.gadget === 'tri')!;
    expect(tri).toMatchObject({ rows: 4, used: 3 });
    expect(tri.unused).toEqual([
      ['state(l(1),out)', 'state(l(2),out)', 'state(l(3),out)', 'summary(size,0)'],
    ]);
    // the witness maps' rules all fired
    for (const b of c.rules.filter((x) => x.block !== 'rules' && x.runs > 0))
      expect(b.rules.every((x) => x.fired > 0)).toBe(true);
    expect(coverageGaps(c)).toEqual([
      expect.stringMatching(/^a rule never fired \(rules line \d+\)$/),
      '1 of 4 gadget relation rows never used (tri 3/4)',
    ]);
    expect(r.message).toContain('coverage: a rule never fired');
  }, 120_000);
});
