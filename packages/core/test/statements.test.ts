import { describe, expect, it } from 'vitest';
import { maskTrivia, showTerm, splitStatements } from '../src/index';

const split = (text: string) => splitStatements(text, maskTrivia(text).masked);

describe('statement splitter', () => {
  it('splits at full stops but not at intervals, comments or strings', () => {
    const s = split('a(1..3). % x. y.\n b("."). c :- d.');
    expect(s.map((x) => x.text)).toEqual(['a(1..3)', 'b(".")', 'c :- d']);
    expect(s.map((x) => x.kind)).toEqual(['fact', 'fact', 'rule']);
  });

  it('expands ground facts with pools and intervals', () => {
    const [st] = split('node(a;b;out;x;y;t;f;base).');
    expect(st!.kind).toBe('fact');
    expect(st!.atoms!.map(showTerm)).toHaveLength(8);
    expect(split('edge(at(o2,out), f).')[0]!.atoms!.map(showTerm)).toEqual(['edge(at(o2,out),f)']);
  });

  it('classifies constraints, weak constraints, directives and rules', () => {
    const s = split(':- a, b. :~ c. [1@1] #show a/1. #const n = 3. var(x(1..n)). {a}. a | b.');
    expect(s.map((x) => x.kind)).toEqual([
      'constraint',
      'weak',
      'directive',
      'directive',
      'rule',
      'rule',
      'rule',
    ]);
    expect(s[2]!.directive).toBe('show');
  });

  it('finds head atoms, choices and disjunctions', () => {
    const [choice, disj, normal, cond, neg] = split(
      '1 { col(N,C) : color(C) } 1 :- node(N). a(X) ; b(X) :- c(X). glue((G,K), (pal,K)) :- place(_,G). p(X) : q(X) :- r. -s(1).',
    );
    expect(choice!.choice).toBe(true);
    expect(choice!.head.map((h) => `${h.name}/${h.arity}`)).toEqual(['col/2']);
    expect(disj!.disjunction).toBe(true);
    expect(disj!.head.map((h) => h.name)).toEqual(['a', 'b']);
    expect(normal!.head).toMatchObject([{ name: 'glue', arity: 2, firstArg: '(G,K)' }]);
    expect(cond!.head.map((h) => h.name)).toEqual(['p']);
    expect(neg!.head.map((h) => h.name)).toEqual(['s']);
  });

  it('treats a script section as one directive', () => {
    const text = '#script (lua)\nfunction main(prg) end\n#end.\na.';
    const s = split(text);
    expect(s.map((x) => x.kind)).toEqual(['directive', 'fact']);
    expect(s[0]!.directive).toBe('script');
    expect(s[0]!.text).toContain('function main');
  });

  it('marks a statement without a final full stop', () => {
    const s = split('a. b');
    expect(s[1]).toMatchObject({ text: 'b', terminated: false, kind: 'rule' });
  });
});
