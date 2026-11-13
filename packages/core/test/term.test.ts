import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import { compareTerms, parseTerm, parseTermPool, showTerm, TermError } from '../src/index';

const show = (s: string) => showTerm(parseTerm(s));
const pool = (s: string) => parseTermPool(s).map(showTerm);

describe('ground terms', () => {
  it('parses and prints terms canonically', () => {
    expect(show('state( in(1) , tt )')).toBe('state(in(1),tt)');
    expect(show('-3')).toBe('-3');
    expect(show('-f(a)')).toBe('-f(a)');
    expect(show('(a,b)')).toBe('(a,b)');
    expect(show('(a,)')).toBe('(a,)');
    expect(show('()')).toBe('()');
    expect(show('((a))')).toBe('a');
    expect(show('"x\\"y"')).toBe('"x\\"y"');
    expect(show('at(o2, at(o1, out))')).toBe('at(o2,at(o1,out))');
    expect(show("x'")).toBe("x'");
    expect(show('#sup')).toBe('#sup');
  });

  it('rejects variables, operators and trailing text', () => {
    expect(() => parseTerm('f(X)')).toThrow(TermError);
    expect(() => parseTerm('f(_)')).toThrow(/variable/);
    expect(() => parseTerm('1+2')).toThrow(TermError);
    expect(() => parseTerm('a b')).toThrow(/after the term/);
    expect(() => parseTerm('f(a;b)')).toThrow(/pools/);
    expect(() => parseTerm('f(1..2)')).toThrow(/intervals/);
  });

  it('expands pools and intervals', () => {
    expect(pool('node(t;f;base)')).toEqual(['node(t)', 'node(f)', 'node(base)']);
    expect(pool('p(1,a;2,b)')).toEqual(['p(1,a)', 'p(2,b)']);
    expect(pool('in(1..3)')).toEqual(['in(1)', 'in(2)', 'in(3)']);
    // `;` separates whole argument tuples: e(1..2,a) or e(b)
    expect(pool('e(1..2, a;b)')).toEqual(['e(1,a)', 'e(2,a)', 'e(b)']);
    expect(pool('x((a;b),c)')).toEqual(['x(a,c)', 'x(b,c)']);
    expect(pool('v(3..1)')).toEqual([]);
    expect(() => parseTermPool('v(1..n)')).toThrow(/integers/);
  });
});

const ORDER_SAMPLE = [
  '1',
  '-3',
  'a',
  'b',
  'zz',
  'f(a)',
  'f(b)',
  'f(a,b)',
  'g(a)',
  '"s"',
  '"a"',
  '(a,b)',
  '(a,)',
  '(1,2,3)',
  'ff(1)',
  '-a',
  '-f(a)',
  'aa(1,1,1)',
  '()',
  'f(-1)',
  'f(1)',
  'f(x(1))',
  'f("a")',
  '#inf',
  '#sup',
];

describe('term order', () => {
  const engine = createNodeEngine();
  afterAll(() => engine.dispose());

  it('agrees with clingo', async () => {
    const program = `t(${ORDER_SAMPLE.join(';')}).
      n(X,N) :- t(X), N = #count { Y : t(Y), Y < X }.
      #show n/2.`;
    const r = await engine.solve({ program });
    expect(r.status).toBe('sat');
    const rank = new Map<string, number>();
    for (const atom of r.models[0]!) {
      const t = parseTerm(atom);
      if (t.t !== 'fun') throw new Error(atom);
      rank.set(showTerm(t.args[0]!), (t.args[1] as { v: number }).v);
    }
    const ours = ORDER_SAMPLE.map(show).sort((a, b) => compareTerms(parseTerm(a), parseTerm(b)));
    const clingos = [...rank.keys()].sort((a, b) => rank.get(a)! - rank.get(b)!);
    expect(ours).toEqual(clingos);
  });
});
