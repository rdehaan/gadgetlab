// The problem wizard (milestone 14): for every shape and kind of witness, the
// scaffold parses, passes lint, and its test on the problem runs.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  checkProject,
  lint,
  parseProject,
  scaffoldError,
  scaffoldProblem,
  scaffoldRoles,
  SCAFFOLD_SHAPES,
  SCAFFOLD_WITNESSES,
} from '../src/index';

const pool = createNodePool();
afterAll(() => pool.dispose());

describe('scaffoldProblem', () => {
  for (const shape of SCAFFOLD_SHAPES)
    for (const witness of SCAFFOLD_WITNESSES)
      it(`${shape} with ${witness}: parses, lints clean, and its test runs`, async () => {
        const text = scaffoldProblem({ name: 'p', shape, witness, header: true });
        const project = parseProject(text, 'p.gdg');
        expect(project.diagnostics).toEqual([]);
        expect(lint(project)).toEqual([]);
        expect(text).toContain('% TODO');
        const r = await checkProject(project, pool, { concurrency: pool.size });
        const test = r.objects.find((o) => o.name === 'p_encoding')!;
        expect(test.status, test.message).toBe('tested');
        expect(test.test!.summary.subject).toBe('problem');
        // the yes stub holds for the skeleton; the no stub waits for the constraints
        expect(r.objects.find((o) => o.name === 'p_yes')!.status).toBe('verified');
        expect(r.objects.find((o) => o.name === 'p_no')!.status).toBe('refuted');
      }, 60_000);

  it('takes predicate names by role', () => {
    expect(scaffoldRoles('graph').map((r) => r.role)).toEqual(['node', 'edge']);
    const text = scaffoldProblem({
      name: 'indset',
      shape: 'graph',
      witness: 'subset',
      names: { node: 'vertex', edge: 'adj', witness: 'chosen' },
    });
    expect(text).toContain('instance { vertex(elem). adj(elem, elem). }');
    expect(text).toContain('{ chosen(X) } :- vertex(X).');
    expect(lint(parseProject(`gadgetlab 1\n${text}`, 'p.gdg'))).toEqual([]);
  });

  it('rejects bad names', () => {
    expect(scaffoldError({ name: 'Bad', shape: 'graph', witness: 'subset' })).toMatch(/block name/);
    expect(
      scaffoldError({ name: 'p', shape: 'graph', witness: 'subset', names: { edge: 'node' } }),
    ).toMatch(/names both/);
    expect(
      scaffoldError({ name: 'p', shape: 'graph', witness: 'subset', names: { edge: 'state' } }),
    ).toMatch(/reserved/);
    expect(() => scaffoldProblem({ name: '1x', shape: 'graph', witness: 'subset' })).toThrow();
  });
});
