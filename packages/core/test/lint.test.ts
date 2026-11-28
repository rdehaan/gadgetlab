import { describe, expect, it } from 'vitest';
import { lint, LINT_CODES, parseProject } from '../src/index';
import { COL3, example } from './helpers';

/** Lint codes reported for COL3 plus the given blocks. */
function codes(blocks: string, base = COL3): string[] {
  const p = parseProject(base + blocks);
  expect(p.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return lint(p).map((d) => d.code ?? '-');
}

function first(blocks: string, base = COL3) {
  return lint(parseProject(base + blocks))[0]!;
}

const GADGET = (facts: string, extra = '') =>
  `gadget g : col3 { ports { t. f. base. } facts { node(t;f;base). ${facts} } ${extra} }`;

describe('lint', () => {
  it('is clean on the worked example', () => {
    expect(lint(example('sat3_to_col3'))).toEqual([]);
  });

  it('lists every code of the spec', () => {
    expect(LINT_CODES.map((c) => c.code)).toEqual([
      'L01',
      'L02',
      'L03',
      'L04',
      'L05',
      'L06',
      'L07',
      'L08',
      'L09',
      'L10',
      'L11',
      'L12',
      'L13',
      'L14',
      'L15',
      'L16',
      'L17',
      'L18',
      'L19',
      'L20',
      'L21',
    ]);
  });

  it('L01: reserved names only in their owner blocks', () => {
    expect(codes(GADGET('state(t,tt).'))).toEqual(['L01']);
    expect(codes(GADGET('port(x).'))).toEqual(['L01']);
    expect(codes(GADGET('color(y).'))).toEqual(['L01']);
    expect(codes(GADGET('gl_x(t).'))).toEqual(['L01']);
    expect(codes(GADGET('', 'observe { state(P,x) :- port(P). summary(cost,1). }'))).toEqual([]);
    // the same name with another arity is not reserved
    expect(codes(GADGET('', 'observe { aux(P) :- port(P). state(a,b,c) :- aux(a). }'))).toEqual([]);
    const d = first(GADGET('place(g,i).'));
    expect(d).toMatchObject({ code: 'L01', block: 'g', line: 16 });
    expect(d.message).toBe('`place/2` is reserved; only `parts` and `rules` may define it');
  });

  it('L02: no #show, optimisation or weak constraints in user blocks', () => {
    expect(codes(GADGET('#show node/1.'))).toEqual(['L02']);
    expect(codes(GADGET('#minimize { 1,X : node(X) }.'))).toEqual(['L02']);
    expect(codes(GADGET(':~ node(X). [1@1,X]'))).toEqual(['L02']);
    expect(codes(GADGET('#const k = 2.'))).toEqual([]);
  });

  it('L03: a Lua script must not define main', () => {
    expect(codes(GADGET('#script (lua)\nfunction main(prg) end\n#end.'))).toEqual(['L03']);
    expect(codes(GADGET('#script (lua)\nfunction f(x) return x end\n#end.'))).toEqual([]);
  });

  it('L04: duplicate names, duplicate, unknown and missing sub-blocks', () => {
    expect(codes(GADGET('') + 'gadget g : col3 { ports { a. } facts { node(a). } }')).toEqual([
      'L04',
    ]);
    expect(codes(GADGET('', 'facts { }'))).toEqual(['L04']);
    expect(codes(GADGET('', 'parts { }'))).toEqual(['L04']);
    expect(codes('gadget h : col3 { ports { } }')).toEqual(['L04']);
    expect(codes('problem q { instance { } witness { } }', 'gadgetlab 1\n')).toEqual(['L04']);
    expect(
      codes(
        'problem q { instance { v(elem). } witness { } encoding { } exists { } check { } }',
        'gadgetlab 1\n',
      ),
    ).toEqual(['L04']);
    expect(
      codes(
        'problem q { instance { v(elem). } witness { } exists { } forall { } exists { } check { } }',
        'gadgetlab 1\n',
      ),
    ).toEqual([]);
    expect(codes(GADGET('') + 'contract k on g exact { }')).toEqual(['L04']);
    expect(first('gadget h : col3 { ports { } facts { } views { } }').message).toMatch(
      /unknown sub-block `views` in a gadget; allowed: params, ports/,
    );
  });

  it('L05: ground facts against the instance signature', () => {
    expect(codes(GADGET('edge(t).'))).toEqual(['L05']);
    expect(codes(GADGET('colour(t,r).'))).toEqual(['L05']);
    expect(codes(GADGET('edge(t,"f").'))).toEqual(['L05']);
    expect(codes(GADGET('edge(t,f). node(x;y). edge(at(i,p),f).'))).toEqual([]);
    // rules are left to clingo
    expect(codes(GADGET('foo(X) :- node(X).'))).toEqual([]);
    const sorts = `gadgetlab 1
problem p { sorts { sign = {pos, neg}. } instance { v(elem). lit(elem, int, elem, sign). } witness { } encoding { } }
`;
    expect(codes('instance i : p { facts { v(x). lit(c,1,x,pos). } }', sorts)).toEqual([]);
    expect(codes('instance i : p { facts { lit(c,1,x,maybe). } }', sorts)).toEqual(['L05']);
    expect(codes('instance i : p { facts { lit(c,one,x,pos). } }', sorts)).toEqual(['L05']);
    // a gadget parameter is an integer; the same name in an instance is not
    const sched =
      'gadgetlab 1\nproblem s { instance { job(elem). dur(elem, int). } witness { on(elem). } encoding { } }\n';
    const of = (text: string) => {
      const p = parseProject(sched + text);
      return [...p.diagnostics, ...lint(p)].map((d) => d.code);
    };
    expect(
      of('gadget g : s { params { d = 2. } ports { j. } facts { job(j). dur(j, d). } }'),
    ).toEqual([]);
    expect(
      of('gadget g : s { params { d = 2. } ports { j. } facts { job(j). dur(j, e). } }'),
    ).toEqual(['L05']);
    expect(of('instance i : s { facts { job(j). dur(j, d). } }')).toEqual(['L05']);
    expect(first('instance i : p { facts { lit(c,1,x,maybe). } }', sorts).message).toBe(
      '`lit(c,1,x,maybe)`: `maybe` is not in sort `sign` = {pos, neg}',
    );
  });

  it('L06: no choice or disjunction where exactly one answer set is needed', () => {
    const red = (rules: string) => `reduction r : col3 -> col3 { rules { ${rules} } }`;
    expect(codes(red('{ out(node(a)) }.'))).toEqual(['L06']);
    expect(codes(red('out(node(a)) ; out(node(b)).'))).toEqual(['L06']);
    expect(codes(red('out(node(a)). out(node(X)) :- node(X).'))).toEqual([]);
  });

  it('L07, L08: unknown gadgets, instances, ports and problem mismatches', () => {
    const other =
      'problem p2 { instance { v(elem). } witness { } encoding { } }\ngadget h : p2 { ports { a. } facts { v(a). } }\n';
    const comp = (parts: string) => `gadget c : col3 composite { ports { t. } parts { ${parts} } }`;
    expect(
      codes(
        GADGET('') +
          other +
          comp('place(g, i1). place(g, i2). glue((i1,t),(i2,t)). expose((i1,t),t).'),
      ),
    ).toEqual([]);
    expect(codes(GADGET('') + other + comp('place(nope, i1).'))).toEqual(['L07']);
    // a ground interval in place is still ground
    expect(codes(GADGET('') + other + comp('place(g, i(1..2)). glue((i(1),t),(i(3),t)).'))).toEqual(
      ['L07'],
    );
    expect(codes(GADGET('') + other + comp('place(g, i1). glue((i1,t),(i9,t)).'))).toEqual(['L07']);
    expect(codes(GADGET('') + other + comp('place(g, i1). glue((i1,zz),(i1,t)).'))).toEqual([
      'L07',
    ]);
    expect(codes(GADGET('') + other + comp('place(g, i1). param(i1, w, 3).'))).toEqual(['L07']);
    expect(codes(GADGET('') + other + comp('place(h, i1).'))).toEqual(['L08']);
    expect(
      codes(GADGET('') + other + 'reduction r : p2 -> col3 { rules { place(h, X) :- v(X). } }'),
    ).toEqual(['L08']);
    // a non-ground place: only the gadget name is checked
    expect(
      codes(GADGET('') + other + comp('place(g, i(N)) :- N = 1..2. glue((i(1),t),(i(3),t)).')),
    ).toEqual([]);
  });

  it('L07, L08 on implement statements', () => {
    const stub =
      'gadget s : col3 stub { ports { a. t. } }\ncontract sc on s exact { table { empty. } }\n';
    expect(codes(GADGET('') + stub + 'implement s by g with a -> t.')).toEqual([]);
    expect(codes(GADGET('') + stub + 'implement s by g with a -> zz.')).toEqual(['L07']);
    expect(codes(GADGET('') + stub + 'implement g by g.')).toEqual(['L07']);
    expect(codes(GADGET('') + stub + 'implement s by nope.')).toEqual(['L07']);
    const other =
      'problem p2 { instance { v(elem). } witness { } encoding { } }\ngadget h : p2 { ports { a. } facts { v(a). } }\n';
    expect(codes(GADGET('') + stub + other + 'implement s by h.')).toEqual(['L08']);
  });

  it('L09: a composite that contains itself', () => {
    const c = (name: string, child: string) =>
      `gadget ${name} : col3 composite { ports { } parts { place(${child}, x). } }\n`;
    expect(codes(c('c1', 'c2') + c('c2', 'c1'))).toEqual(['L09', 'L09']);
    expect(codes(c('c1', 'c1'))).toEqual(['L09']);
    expect(first(c('c1', 'c2') + c('c2', 'c1')).message).toBe(
      'composite `c1` contains itself: c1 → c2 → c1',
    );
  });

  it('L10: a stub has exactly one exact contract', () => {
    const stub = 'gadget s : col3 stub { ports { a. } }\n';
    expect(codes(stub)).toEqual(['L10']);
    expect(codes(stub + 'contract k on s sound { table { empty. } }')).toEqual(['L10']);
    expect(codes(stub + 'contract k on s exact { table { empty. } }')).toEqual([]);
    expect(
      codes(stub + 'contract k on s exact { table { } }\ncontract k2 on s exact { table { } }'),
    ).toEqual(['L10']);
  });

  it('L11: no witness maps or abstract test mode with quantified problems', () => {
    const q =
      'problem q { instance { v(elem). } witness { w(elem). } forall { { w(X) } :- v(X). } check { } }\n';
    expect(codes(q + 'reduction r : q -> col3 { rules { } backward concrete { } }')).toEqual([
      'L11',
    ]);
    expect(
      codes(q + 'reduction r : col3 -> q { rules { } }\ntest t on r { instances { } mode both. }'),
    ).toEqual(['L11']);
    expect(
      codes(
        q + 'reduction r : col3 -> q { rules { } }\ntest t on r { instances { } mode concrete. }',
      ),
    ).toEqual([]);
  });

  it('L12, L13: warnings about the signature', () => {
    const base = 'gadgetlab 1\n';
    const d = lint(
      parseProject(
        base +
          'problem h { instance { v(elem). e(elem,elem). } witness { link(elem, elem). } encoding { } }',
      ),
    );
    expect(d.map((x) => [x.code, x.severity])).toEqual([['L12', 'warning']]);
    expect(
      codes(
        'problem h { instance { v(elem). } witness { link(elem, elem). } encoding { } observe { } }',
        base,
      ),
    ).toEqual([]);
    expect(
      codes('problem h { instance { e(elem,elem). } witness { } encoding { } }', base),
    ).toEqual(['L13']);
  });

  it('L14: a port that occurs in no fact', () => {
    const d = lint(
      parseProject(COL3 + 'gadget g : col3 { ports { t. ghost. } facts { node(t). } }'),
    );
    expect(d).toMatchObject([
      { code: 'L14', severity: 'warning', message: 'port `ghost` occurs in no fact' },
    ]);
    // not checked when facts has rules
    expect(codes('gadget g : col3 { ports { ghost. } facts { node(X) :- X = ghost. } }')).toEqual(
      [],
    );
  });

  it('reports unresolved references without a code', () => {
    const d = lint(
      parseProject(COL3 + 'gadget g : col4 { ports { } facts { } }\nproperty q on col3 { sat(). }'),
    );
    expect(d.map((x) => [x.code, x.message])).toEqual([
      [undefined, 'unknown problem `col4`'],
      [undefined, '`col3` is a problem, not a gadget'],
    ]);
  });
});

describe('lint of properties (errors without a code)', () => {
  const msgs = (prop: string) =>
    lint(parseProject(COL3 + GADGET('', '') + '\n' + prop)).map((d) => [d.code, d.message]);

  it('accepts bound variables, sort domains and local variables in braces', () => {
    expect(
      msgs(
        'property p on g { forall A in {tt}: forall C in color: sat(state(t,A), col(t,C), #count { X : node(X) } > 0, not col(f,_)) & A = tt. }',
      ),
    ).toEqual([]);
  });

  it('reports unbound and rebound variables', () => {
    expect(msgs('property p on g { sat(state(t,A)). }')).toEqual([
      [undefined, 'variable `A` is not bound by a quantifier'],
    ]);
    expect(msgs('property p on g { forall A in {tt}: A = B. }')).toEqual([
      [undefined, 'variable `B` is not bound by a quantifier'],
    ]);
    expect(msgs('property p on g { forall A in {tt}: forall A in {ff}: A = A. }')).toEqual([
      [undefined, 'variable `A` is already bound'],
    ]);
    expect(msgs('property p on g { forall A in {B}: A = A. }')[0]![1]).toMatch(/`B` is not bound/);
    expect(msgs('property p on g { _ = a. }')[0]![1]).toMatch(/anonymous variable/);
  });

  it('reports unknown sorts in domains', () => {
    expect(msgs('property p on g { forall A in shape: A = A. }')).toEqual([
      [undefined, 'unknown sort `shape`; problem `col3` declares color'],
    ]);
  });

  it('checks the for clause against the parameters of the gadget', () => {
    const P = COL3 + 'gadget h : col3 { params { w = 1. } ports { t. } facts { node(t). } }\n';
    const m = (prop: string) => lint(parseProject(P + prop)).map((d) => d.message);
    expect(m('property p on h for w in 1..3 { w > 0. }')).toEqual([]);
    expect(m('property p on h for k in 1..3 { k > 0. }')).toEqual([
      'gadget `h` has no parameter `k`; its parameters are w',
    ]);
    expect(m('property p on h for w in color { w > 0. }')).toEqual([
      'parameter `w` takes integers; its domain contains `r`',
    ]);
    expect(m('property p on h for w in {1}, w in {2} { w > 0. }')).toEqual([
      'parameter `w` is swept twice',
    ]);
  });

  it('reports formula syntax errors at the formula position', () => {
    const text = COL3 + 'property p on g { forall A in {tt}: sat(state(t,A)) <-> . }';
    const d = parseProject(text).diagnostics;
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ severity: 'error', block: 'p', line: text.split('\n').length });
    expect(d[0]!.message).toMatch(/expected a formula/);
  });
});
