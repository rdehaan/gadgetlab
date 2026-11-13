import { describe, expect, it } from 'vitest';
import { isDeterministic, maskTrivia, showTerm, splitStatements } from '../src/index';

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

describe('determinism of a check (spec §7, the shortcut)', () => {
  const det = (text: string) => {
    const { masked } = maskTrivia(text);
    return isDeterministic(splitStatements(text, masked), masked);
  };

  it('accepts the check of qdnf2', () => {
    expect(
      det(`off(T) :- lit(T,_,X,pos), not true(X).
           off(T) :- lit(T,_,X,neg), true(X).
           holds  :- term(T), not off(T).
           :- not holds.`),
    ).toBe(true);
  });

  it('accepts facts, constraints, positive recursion and #const', () => {
    expect(
      det('#const n = 3. p(1..n). reach(X,Y) :- e(X,Y). reach(X,Z) :- reach(X,Y), e(Y,Z).'),
    ).toBe(true);
    expect(det(':- a, not b.')).toBe(true);
    expect(det('')).toBe(true);
  });

  it('rejects choice rules and disjunction', () => {
    expect(det('{ t(X) } :- e(X). :- t(a).')).toBe(false);
    expect(det('1 { col(N,C) : color(C) } 1 :- node(N).')).toBe(false);
    expect(det('a ; b :- c.')).toBe(false);
    expect(det('a | b.')).toBe(false);
  });

  it('rejects recursion through negation, aggregates and conditional literals', () => {
    expect(det('a :- not b. b :- not a.')).toBe(false);
    expect(det('a :- not a.')).toBe(false);
    expect(det('p(X) :- q(X), not r(X). r(X) :- s(X), p(X).')).toBe(false);
    expect(det('n(N) :- N = #count { X : n(X) }.')).toBe(false);
    expect(det('a :- b : c. c :- a.')).toBe(false);
    // stratified uses of the same constructs are fine
    expect(det('n(N) :- N = #count { X : q(X) }. a :- not n(0).')).toBe(true);
  });

  it('rejects weak constraints, scripts and other directives', () => {
    expect(det(':~ a. [1@1]')).toBe(false);
    expect(det('#external a. b :- a.')).toBe(false);
    expect(det('#minimize { 1,X : t(X) }.')).toBe(false);
    expect(det('#show a/0.')).toBe(false);
  });

  it('rejects heads it cannot read', () => {
    expect(det('p(X) : q(X) :- r.')).toBe(false);
    expect(det('#count { X : p(X) } = 1 :- r.')).toBe(false);
  });
});
