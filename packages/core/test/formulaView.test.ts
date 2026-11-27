// The formula view (milestone 15): the `formula` view line, the scene drawn
// from facts and a witness, and its edits through editBlock.
import { describe, expect, it } from 'vitest';
import {
  editBlock,
  formulaAddClause,
  formulaAddLiteral,
  formulaAddVariable,
  formulaFlip,
  formulaRemoveClause,
  formulaRemoveLiteral,
  formulaScene,
  getBlock,
  loadProject,
  parseProject,
  viewOf,
} from '../src/index';
import { diskLoader } from './helpers';

const std = async (name: string) => {
  const p = await loadProject(`std:${name}`, diskLoader);
  return { project: p, problem: getBlock(p, name, 'problem')! };
};

describe('the formula view line', () => {
  it('reads the clause, literal and variable predicates and the signs', async () => {
    const { problem } = await std('sat3');
    expect(viewOf(problem).formula).toEqual({
      clause: 'clause',
      lit: { pred: 'lit', arity: 4, clause: 0, variable: 2, sign: 3, index: 1 },
      vars: ['var'],
      pos: 'pos',
      neg: 'neg',
      truth: 'true',
    });
    const cnf = (await std('cnf')).problem;
    expect(viewOf(cnf).formula?.lit).toEqual({
      pred: 'lit',
      arity: 3,
      clause: 0,
      variable: 1,
      sign: 2,
    });
    const q = (await std('qcnf2')).problem;
    expect(viewOf(q).formula?.vars).toEqual(['avar', 'evar']);
    expect(viewOf(q).diagnostics).toEqual([]);
  });

  it('warns about a line that does not fit the signature', () => {
    const p = parseProject(
      `gadgetlab 1
problem p {
  sorts { sign = {pos, neg}. }
  instance { var(elem). clause(elem). lit(elem, int, elem, sign). }
  witness { true(elem). }
  encoding { }
  view { formula clause(C) lit(C,I,X,S) var(X) up down. }
}`,
      'p.gdg',
    );
    const v = viewOf(getBlock(p, 'p', 'problem')!);
    expect(v.formula).toBeUndefined();
    expect(v.diagnostics[0]!.message).toMatch(/values `up` and `down`/);
  });
});

describe('the formula scene', () => {
  it('draws clauses as rows of literals, coloured by the witness', async () => {
    const { problem } = await std('sat3');
    const spec = viewOf(problem).formula!;
    const facts = [
      'var(x)',
      'var(y)',
      'clause(c1)',
      'clause(c2)',
      'lit(c1,1,x,pos)',
      'lit(c1,2,y,neg)',
      'lit(c2,1,y,pos)',
    ];
    const s = formulaScene(spec, facts, ['true(x)']);
    expect(s.groups).toEqual([
      {
        pred: 'var',
        variables: [
          { name: 'x', value: true },
          { name: 'y', value: false },
        ],
      },
    ]);
    expect(
      s.clauses.map((c) => [
        c.name,
        c.satisfied,
        c.literals.map((l) => [l.variable, l.positive, l.value]),
      ]),
    ).toEqual([
      [
        'c1',
        true,
        [
          ['x', true, true],
          ['y', false, true],
        ],
      ],
      ['c2', false, [['y', true, false]]],
    ]);
    expect(formulaScene(spec, facts).painted).toBe(false);
  });

  it('groups the variables of a quantified problem by block', async () => {
    const { problem } = await std('qcnf2');
    const s = formulaScene(viewOf(problem).formula!, [
      'avar(x)',
      'evar(y)',
      'clause(c)',
      'lit(c,1,x,pos)',
    ]);
    expect(s.groups.map((g) => [g.pred, g.variables.map((v) => v.name)])).toEqual([
      ['avar', ['x']],
      ['evar', ['y']],
    ]);
  });
});

describe('formula edits', () => {
  const text = `gadgetlab 1
include "std:sat3".
instance f : sat3 {
  facts { var(x;y). clause(c1). lit(c1,1,x,pos). }  % a comment stays
}
`;
  it('add a clause, a variable and a literal, flip a sign, and remove', async () => {
    const { problem } = await std('sat3');
    const spec = viewOf(problem).formula!;
    const scene = () => formulaScene(spec, ['var(x)', 'var(y)', 'clause(c1)', 'lit(c1,1,x,pos)']);
    let t = editBlock(text, 'f', formulaAddClause(spec, scene()), { problem }).text;
    expect(t).toContain('clause(c2).');
    t = editBlock(t, 'f', formulaAddVariable(spec, scene()), { problem }).text;
    expect(t).toContain('var(v1).');
    t = editBlock(t, 'f', formulaAddLiteral(spec, scene(), 'c1', 'y', false), { problem }).text;
    expect(t).toContain('lit(c1,2,y,neg).');
    const lit = scene().clauses[0]!.literals[0]!;
    t = editBlock(t, 'f', formulaFlip(spec, lit, 'c1'), { problem }).text;
    expect(t).toContain('lit(c1,1,x,neg)');
    expect(t).not.toContain('lit(c1,1,x,pos)');
    expect(t).toContain('% a comment stays');
    t = editBlock(t, 'f', formulaRemoveLiteral({ ...lit, fact: 'lit(c1,1,x,neg)' }), {
      problem,
    }).text;
    expect(t).not.toContain('lit(c1,1,x,');
    const c = formulaScene(spec, ['clause(c2)']).clauses[0]!;
    t = editBlock(t, 'f', formulaRemoveClause(spec, c), { problem }).text;
    expect(t).not.toContain('clause(c2)');
  });
});
