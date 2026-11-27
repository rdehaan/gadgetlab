import { describe, expect, it } from 'vitest';
import {
  domainValues,
  evalTerm,
  FormulaError,
  parseDomain,
  parseFormula,
  showTerm,
  SourceFile,
  substituteLiteral,
  type Formula,
  type FTerm,
  type Term,
} from '../src/index';

const file = (text: string) => new SourceFile('f.gdg', text);
const parse = (text: string) => parseFormula(file(text), 0, text.length);

/** A compact rendering of the AST: fully parenthesised. */
function show(f: Formula): string {
  switch (f.f) {
    case 'quant':
      return `${f.q} ${f.vars.map((v) => v.name).join(',')} in ${f.domain.kind}: ${show(f.body)}`;
    case 'bin':
      return `(${show(f.l)} ${f.op} ${show(f.r)})`;
    case 'not':
      return `!${show(f.x)}`;
    case 'query':
      return `${f.kind}[${f.literals.map((l) => l.text).join(' | ')}]`;
    case 'cmp':
      return `${term(f.l)}${f.op}${term(f.r)}`;
  }
}
function term(x: FTerm): string {
  switch (x.t) {
    case 'var':
      return x.name;
    case 'num':
      return String(x.v);
    case 'str':
      return JSON.stringify(x.v);
    case 'fun':
      return x.args.length || x.name === '' ? `${x.name}(${x.args.map(term).join(',')})` : x.name;
    case 'arith':
      return `[${term(x.l)}${x.op}${term(x.r)}]`;
    case 'minus':
      return `-${term(x.x)}`;
    case 'count':
      return `count[${x.literals.map((l) => l.text).join(' | ')}]`;
  }
}

const env = (vars: Record<string, Term> = {}, params: Record<string, number> = {}) => ({
  vars: new Map(Object.entries(vars)),
  params: new Map(Object.entries(params)),
});

describe('formula parser', () => {
  it('parses the or2_iff formula of the spec', () => {
    expect(
      show(
        parse(
          'forall A, B in {tt, ff}:\n  sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt)',
        ),
      ),
    ).toBe('forall A,B in set: (sat[state(a,A) | state(b,B) | state(out,tt)] <-> (A=tt | B=tt))');
  });

  it('parses count(literals) as a term of comparisons', () => {
    expect(show(parse('forall A in {tt, ff}: count(state(a,A), not x) = 1'))).toBe(
      'forall A in set: count[state(a,A) | not x]=1',
    );
    expect(show(parse('2 * count(p) >= count(q) + 1'))).toBe('[2*count[p]]>=[count[q]+1]');
    // a predicate named count is still an atom inside literals
    expect(show(parse('sat(count(3))'))).toBe('sat[count(3)]');
  });

  it('follows the precedence of spec §4: ! & | -> <->', () => {
    expect(show(parse('!a=a & b=b | c=c -> d=d <-> e=e'))).toBe(
      '((((!a=a & b=b) | c=c) -> d=d) <-> e=e)',
    );
    expect(show(parse('a=a | b=b & c=c'))).toBe('(a=a | (b=b & c=c))');
  });

  it('makes -> right-associative and <-> left-associative', () => {
    expect(show(parse('a=a -> b=b -> c=c'))).toBe('(a=a -> (b=b -> c=c))');
    expect(show(parse('a=a <-> b=b <-> c=c'))).toBe('((a=a <-> b=b) <-> c=c)');
  });

  it('lets a quantifier body extend as far as possible, also inside a connective', () => {
    expect(show(parse('a=a -> exists X in {1}: X = 1 & b=b'))).toBe(
      '(a=a -> exists X in set: (X=1 & b=b))',
    );
  });

  it('tells parenthesised formulas from comparisons of tuples', () => {
    expect(show(parse('(A, B) = (tt, ff)'))).toBe('(A,B)=(tt,ff)');
    expect(show(parse('(A = tt)'))).toBe('A=tt');
    expect(show(parse('((a) = b)'))).toBe('a=b');
  });

  it('parses forced, qsat, negation and arithmetic', () => {
    expect(show(parse('forced(not state(out,ff), not not col(x,r))'))).toBe(
      'forced[not state(out,ff) | not not col(x,r)]',
    );
    expect(show(parse('qsat(state(a,tt))'))).toBe('qsat[state(a,tt)]');
    expect(show(parse('K >= 2*w + -1'))).toBe('K>=[[2*w]+-1]');
    expect(show(parse('!!sat()'))).toBe('!!sat[]');
  });

  it('splits literals at top-level commas only, and keeps comments out', () => {
    const f = parse('sat(p(1,2), #count { X : q(X,Y) } = 2, % note\n Y < 3)') as Extract<
      Formula,
      { f: 'query' }
    >;
    expect(f.literals.map((l) => l.text.trim())).toEqual([
      'p(1,2)',
      '#count { X : q(X,Y) } = 2',
      'Y < 3',
    ]);
    expect(f.literals[0]!.atom).toBeDefined();
    expect(f.literals[1]!.atom).toBeUndefined();
    expect(f.literals[1]!.vars.map((v) => [v.name, v.inBraces])).toEqual([
      ['X', true],
      ['X', true],
      ['Y', true],
    ]);
    expect(f.literals[2]!.vars.map((v) => [v.name, v.inBraces])).toEqual([['Y', false]]);
  });

  it('classifies [not [not]] atom literals, but not those with `_`', () => {
    const lits = (
      parse('sat(state(a,X), not state(b,tt), not not p, col(x,_), -p, X != 1)') as {
        literals: { atom?: unknown; neg: number }[];
      }
    ).literals;
    expect(lits.map((l) => (l.atom ? l.neg : '-'))).toEqual([0, 1, 2, '-', '-', '-']);
  });

  it('reports errors at file offsets', () => {
    const text = 'gadgetlab 1\nforall A in {tt}: sat(state(a,A)) <-> ';
    const start = text.indexOf('forall');
    try {
      parseFormula(file(text), start, text.length);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(FormulaError);
      expect((e as FormulaError).message).toMatch(/expected a formula/);
      expect((e as FormulaError).start).toBe(text.length);
    }
    expect(() => parse('sat(a,, b)')).toThrow(/empty literal/);
    expect(() => parse('forall a in {1}: a = 1')).toThrow(/expected a variable/);
    expect(() => parse('A = tt B = ff')).toThrow(/unexpected `B`/);
    expect(() => parse('sat(state(a,tt)')).toThrow(/never closed/);
    expect(() => parse('A ~ B')).toThrow(/unexpected `~`/);
  });
});

describe('domains and terms', () => {
  const sorts = new Map<string, Term[]>([
    ['color', [{ t: 'fun', name: 'r', args: [], neg: false }]],
  ]);
  const values = (text: string, e = env()) =>
    domainValues(parseDomain(file(text), 0, text.length), e, sorts).map(showTerm);

  it('expands sets, intervals and sorts', () => {
    expect(values('{tt, ff, tt, in(1)}')).toEqual(['tt', 'ff', 'in(1)']);
    expect(values('1..4')).toEqual(['1', '2', '3', '4']);
    expect(values('-1..w', env({}, { w: 1 }))).toEqual(['-1', '0', '1']);
    expect(values('3..1')).toEqual([]);
    expect(values('color')).toEqual(['r']);
    expect(() => values('shape')).toThrow(/unknown sort/);
  });

  it('evaluates terms with bindings, parameters and integer arithmetic', () => {
    const t = (text: string, e = env()) =>
      showTerm(evalTerm((parse(`${text} = 0`) as { l: FTerm }).l, e));
    expect(t('f(A, w)', env({ A: { t: 'num', v: 2 } }, { w: 3 }))).toBe('f(2,3)');
    expect(t('2*w - 1', env({}, { w: 3 }))).toBe('5');
    expect(t('-p')).toBe('-p');
    expect(() => t('a + 1')).toThrow(/needs integers/);
    expect(() => t('X')).toThrow(/not bound/);
  });

  it('substitutes bindings into literal text', () => {
    const f = parse('sat(p(X, Y), X < Y, q(Z))') as {
      literals: Parameters<typeof substituteLiteral>[0][];
    };
    const e = env({ X: { t: 'num', v: -2 }, Y: { t: 'fun', name: 'tt', args: [], neg: false } });
    expect(f.literals.map((l) => substituteLiteral(l, e))).toEqual([
      'p((-2), tt)',
      '(-2) < tt',
      'q(Z)',
    ]);
  });
});
