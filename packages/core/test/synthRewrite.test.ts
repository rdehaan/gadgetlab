// Program rewriting for gadget synthesis (milestone 17): renaming, choice
// rules, and the two kinds of copies, checked against the solver.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  definedNames,
  killable,
  killCopy,
  parseChoice,
  queryCopy,
  renameAtoms,
  statementsOfText,
} from '../src/index';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

const COL3 = `
1 { col(N,C) : color(C) } 1 :- node(N).
:- edge(X,Y), col(X,C), col(Y,C).
`;

describe('renameAtoms', () => {
  const names = new Set(['col', 'in', 'state', 'ok', 'holds']);
  it('renames atoms, not terms or aggregate tuples', () => {
    expect(renameAtoms('state(P,in) :- port(P), in(P).', names, 'p_')).toBe(
      'p_state(P,in) :- port(P), p_in(P).',
    );
    expect(renameAtoms('1 { col(N,C) : color(C) } 1 :- node(N).', names, 'p_')).toBe(
      '1 { p_col(N,C) : color(C) } 1 :- node(N).',
    );
    expect(renameAtoms('K = #count { in(X),X : in(X), ok(X) }', names, 'p_')).toBe(
      'K = #count { in(X),X : p_in(X), p_ok(X) }',
    );
    expect(renameAtoms('holds :- not ok(c). % in(x)', names, 'p_')).toBe(
      'p_holds :- not p_ok(c). % in(x)',
    );
    expect(renameAtoms('p(@in(X)) :- #true.', names, 'p_')).toBe('p(@in(X)) :- #true.');
  });
});

describe('parseChoice', () => {
  it('reads bounds, elements and the body', () => {
    expect(parseChoice('1 { col(N,C) : color(C) } 1 :- node(N)')).toEqual({
      lower: '1',
      upper: '1',
      elements: [{ atom: 'col(N,C)', conds: 'color(C)' }],
      body: 'node(N)',
    });
    expect(parseChoice('{ in(X) } :- node(X)')).toEqual({
      elements: [{ atom: 'in(X)', conds: '' }],
      body: 'node(X)',
    });
    expect(parseChoice('1 { col(N,r); col(N,g) } 1 :- pre(N)')!.elements).toHaveLength(2);
    expect(parseChoice('K { in(X) : node(X) } K :- k(K)')).toMatchObject({
      lower: 'K',
      upper: 'K',
    });
  });
});

describe('copies', () => {
  const st = statementsOfText(COL3);
  const names = new Set([...definedNames(st), 'col']);
  it('a program in guess-and-check form is killable', () => {
    expect(killable(st, new Set(['col']))).toBe(true);
    expect(killable(statementsOfText('a ; b.'), new Set())).toBe(false);
    expect(killable(statementsOfText('col(a,r) :- node(a).'), new Set(['col']))).toBe(false);
  });

  const solve = async (text: string) => (await engine.solve({ program: text, models: 1 })).status;

  // kill holds iff the witness is not a 3-colouring of the graph
  const cases: [string, string[], boolean][] = [
    ['node(a;b). edge(a,b).', ['col(a,r)', 'col(b,g)'], false],
    ['node(a;b). edge(a,b).', ['col(a,r)', 'col(b,r)'], true], // a constraint
    ['node(a;b). edge(a,b).', ['col(a,r)'], true], // a bound: b has no colour
    ['node(a). ', ['col(a,r)', 'col(z,g)'], true], // unsupported: z is no node
    ['node(a;b).', ['col(a,r)', 'col(b,r)'], false],
  ];
  for (const [facts, witness, killed] of cases)
    it(`kill copy: ${facts} with ${witness.join(' ')} is ${killed ? 'killed' : 'alive'}`, async () => {
      const prog = [
        'color(r;g;b).',
        facts,
        ...killCopy(st, names, 'k1_', 'gl_kill', witness),
        ':- not gl_kill.',
      ].join('\n');
      expect(await solve(prog)).toBe(killed ? 'sat' : 'unsat');
    });

  it('a query copy finds a solution only under its guard', async () => {
    const copy = queryCopy(st, names, 'q1_', 'g').join('\n');
    // K4 has no 3-colouring: the copy is consistent without its guard, not with it
    const k4 = 'node(a;b;c;d). edge(X,Y) :- node(X), node(Y), X < Y.';
    expect(await solve(`color(r;g;b). ${k4}\n${copy}`)).toBe('sat');
    expect(await solve(`color(r;g;b). ${k4}\ng.\n${copy}`)).toBe('unsat');
    expect(
      await solve(`color(r;g;b). node(a;b). edge(a,b).\ng.\n${copy}\n:- not q1_col(a,r).`),
    ).toBe('sat');
  });
});
