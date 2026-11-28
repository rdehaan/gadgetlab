// Shrinking (M20): a failing source instance is reduced to a small one that
// fails the same way, within the test's family by default.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import { parseProject, runTest, composeContext, shrinkInstance, type Test } from '../src/index';
import { exampleText } from './helpers';

const engine = createNodePool();
afterAll(() => engine.dispose());

// the broken reduction of the example (no conflict edges), tested for equivalence on a family
// with a constant: every formula with one variable and m clauses
const text = exampleText('sat3_to_is').replace(
  /test tiny_broken on broken_no_conflicts \{[\s\S]*?\n\}/,
  `test tiny_broken on broken_no_conflicts {
  instances {
    #const m = 3.
    var(x).  clause(c(1..m)).
    lt(x,pos,1). lt(x,neg,2).
    1 { lit(C,I,X,S) : lt(X,S,_) } 1 :- clause(C), I = 1..3.
    :- lit(C,I,X,S), lit(C,I+1,Y,T), lt(X,S,A), lt(Y,T,B), A > B.
  }
  expect equivalent.
  mode concrete.
}`,
);
const project = parseProject(text, 'shrink.gdg');
const test = project.byName.get('tiny_broken') as Test;

async function failing(): Promise<string[]> {
  const r = await runTest(test, composeContext(project, engine), { concurrency: engine.size });
  expect(r.status).toBe('refuted');
  // the largest failing instance: three clauses
  const rows = r.rows.filter((x) => x.outcome === 'fail');
  return rows.sort((a, b) => b.facts.length - a.facts.length)[0]!.facts;
}

describe('shrinkInstance', () => {
  it('shrinks within the family by lowering its constant', async () => {
    const facts = await failing();
    expect(facts.filter((f) => f.startsWith('clause('))).toHaveLength(3);
    const r = await shrinkInstance(project, test, facts, engine);
    expect(r.status).toBe('shrunk');
    expect(r.kind).toBe('no-to-yes');
    expect(r.within).toBe('family');
    expect(r.consts).toEqual({ m: 2 });
    // two clauses remain: x x x and -x -x -x, with all their literals
    expect(r.facts.filter((f) => f.startsWith('clause('))).toHaveLength(2);
    expect(r.facts.filter((f) => f.startsWith('lit('))).toHaveLength(6);
    expect(r.row?.outcome).toBe('fail');
    expect(r.message).toContain("in the test's family with m = 2");
  }, 120_000);

  it('with any instance allowed, it may leave the family', async () => {
    const facts = await failing();
    const r = await shrinkInstance(project, test, facts, engine, { within: 'any' });
    expect(r.status).toBe('shrunk');
    // a clause may lose literals now: fewer facts than within the family
    expect(r.facts.length).toBeLessThan(9);
    expect(r.message).toContain('may lie outside');
  }, 120_000);

  it('refuses an instance that does not fail', async () => {
    const ok = [
      'clause(c(1))',
      'lit(c(1),1,x,pos)',
      'lit(c(1),2,x,pos)',
      'lit(c(1),3,x,pos)',
      'var(x)',
    ];
    const r = await shrinkInstance(project, test, ok, engine);
    expect(r.status).toBe('error');
    expect(r.message).toContain('does not fail');
  }, 60_000);
});
