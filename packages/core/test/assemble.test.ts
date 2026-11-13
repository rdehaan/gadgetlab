import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  assembleGadget,
  computeRelation,
  defaultObserveRules,
  getBlock,
  mapDiagnostics,
  parseProject,
} from '../src/index';
import { example, exampleText } from './helpers';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

describe('program assembly', () => {
  it('assembles or2 in the order of spec §3', () => {
    const p = example('sat3_to_col3');
    const asm = assembleGadget(p, getBlock(p, 'or2', 'gadget')!);
    expect(asm.text).toMatchSnapshot();
    expect(asm.consts).toEqual({});
    // every line has an origin; user lines point at the project file
    expect(asm.origins).toHaveLength(asm.text.split('\n').length - 1);
    const facts = asm.origins.filter((o) => o.kind === 'user' && o.sub === 'facts');
    expect(facts.map((o) => o.kind === 'user' && o.line)).toEqual([60, 61, 62, 63, 64]);
  });

  it('generates default observe rules for witness predicates with one elem argument', () => {
    const p = parseProject(`gadgetlab 1
problem p {
  sorts { color = {r, g}. }
  instance { v(elem). }
  witness { col(elem, color). in(elem). w(int, elem, color). link(elem, elem). }
  encoding { }
}`);
    expect(defaultObserveRules(getBlock(p, 'p', 'problem')!)).toBe(
      [
        'state(P,col(V2)) :- port(P), col(P,V2).',
        'state(P,in) :- port(P), in(P).',
        'state(P,w(V1,V3)) :- port(P), w(V1,P,V3).',
      ].join('\n'),
    );
  });

  it('joins the problem and the gadget observe rules', () => {
    const p = parseProject(`gadgetlab 1
problem p { instance { v(elem). } witness { on(elem). } encoding { { on(X) } :- v(X). }
  observe { state(P,on) :- port(P), on(P). } }
gadget g : p { ports { a. b. } facts { v(a;b). }
  observe { summary(count,N) :- N = #count { X : on(X) }. } }`);
    const asm = assembleGadget(p, getBlock(p, 'g', 'gadget')!);
    expect(asm.text).toContain('state(P,on) :- port(P), on(P).');
    expect(asm.text).toContain('summary(count,N)');
    expect(asm.text).not.toContain('default observe');
  });
});

describe('source maps (acceptance: clingo errors at the project line)', () => {
  /** The worked example with `or2`'s facts edited by `edit`. */
  async function errorIn(edit: (text: string) => string) {
    const text = edit(exampleText('sat3_to_col3'));
    const p = parseProject(text, 'examples/sat3_to_col3.gdg');
    const r = await computeRelation(p, getBlock(p, 'or2', 'gadget')!, engine);
    return { r, lines: text.split('\n') };
  }

  it('reports a syntax error inside a multi-line facts block at its file line and column', async () => {
    const { r, lines } = await errorIn((t) =>
      t.replace('edge(a,x). edge(b,y).', 'edge(a,x). edge(b y).'),
    );
    expect(r.status).toBe('error');
    const d = r.diagnostics.find((x) => x.severity === 'error' && x.line !== undefined)!;
    expect(d).toMatchObject({ file: 'examples/sat3_to_col3.gdg', block: 'or2', source: 'clingo' });
    const line = lines[d.line! - 1]!;
    expect(line).toContain('edge(b y)');
    expect(line.slice(d.col! - 1)).toMatch(/^y\)/);
  });

  it('reports an error on the first line of a body, after the `{`', async () => {
    const { r, lines } = await errorIn((t) =>
      t.replace(
        '  facts {\n    node(a;b;out;x;y;t;f;base).',
        '  facts { foo(1 2).\n    node(a;b;out;x;y;t;f;base).',
      ),
    );
    const d = r.diagnostics.find((x) => x.severity === 'error')!;
    const line = lines[d.line! - 1]!;
    expect(line).toBe('  facts { foo(1 2).');
    expect(line.slice(d.col! - 1)).toMatch(/^2\)/);
  });

  it('reports a grounding error in the problem encoding at the encoding line', async () => {
    const { r, lines } = await errorIn((t) =>
      t.replace(':- edge(X,Y), col(X,C), col(Y,C).', ':- edge(X,Y), col(X,C), col(Y,C), Z < 1.'),
    );
    expect(r.status).toBe('error');
    const d = r.diagnostics.find((x) => x.severity === 'error' && x.line !== undefined)!;
    expect(d.block).toBe('col3');
    expect(lines[d.line! - 1]).toContain('Z < 1');
    expect(d.message).toMatch(/unsafe/);
  });

  it('maps messages from generated lines to their label', () => {
    const p = example('sat3_to_col3');
    const asm = assembleGadget(p, getBlock(p, 'or2', 'gadget')!);
    const portLine =
      asm.origins.findIndex((o) => o.kind === 'generated' && o.label === 'port facts of or2') + 1;
    const [d] = mapDiagnostics(
      asm,
      [{ severity: 'info', message: 'something', line: portLine, col: 1 }],
      'or2',
    );
    expect(d).toEqual({
      severity: 'info',
      source: 'clingo',
      message: 'something (in the port facts of or2)',
      block: 'or2',
    });
  });
});

describe('interface relations', () => {
  const p = example('sat3_to_col3');
  const rel = async (name: string) => {
    const r = await computeRelation(p, getBlock(p, name, 'gadget')!, engine);
    expect(r.status).toBe('ok');
    return r.relation!;
  };

  it('or2 has 21 rows (milestone 1 acceptance)', async () => {
    const r = await rel('or2');
    expect(r.rows).toHaveLength(21);
    expect(r.ports).toEqual(['a', 'b', 'out', 't', 'f', 'base']);
    // both inputs true force the output true
    const both = r.rows.filter((row) => row.includes('state(a,tt)') && row.includes('state(b,tt)'));
    expect(both).toEqual([
      [
        'state(a,tt)',
        'state(b,tt)',
        'state(base,bb)',
        'state(f,ff)',
        'state(out,tt)',
        'state(t,tt)',
      ],
    ]);
  });

  it('palette has one row and varg two', async () => {
    expect((await rel('palette')).rows).toEqual([['state(base,bb)', 'state(f,ff)', 'state(t,tt)']]);
    expect((await rel('varg')).rows).toHaveLength(2);
  });

  it('passes parameters as constants and allows overriding them', async () => {
    const q = parseProject(`gadgetlab 1
problem p { instance { v(elem). } witness { on(elem). } encoding { { on(X) } :- v(X). } }
gadget g : p { params { n = 2. } ports { a. } facts { v(a). v(x(1..n)). }
  observe { summary(on,K) :- K = #count { X : on(X) }. } }`);
    const g = getBlock(q, 'g', 'gadget')!;
    const r1 = await computeRelation(q, g, engine);
    // the problem has no observe rules, so only the gadget's own apply (no defaults)
    expect(r1.relation!.rows.map((row) => row.join(' '))).toEqual([
      'summary(on,0)',
      'summary(on,1)',
      'summary(on,2)',
      'summary(on,3)',
    ]);
    const r2 = await computeRelation(q, g, engine, { params: { n: 0 } });
    expect(r2.relation!.rows).toHaveLength(2);
  });

  it('an unsatisfiable gadget has the empty relation', async () => {
    const q = parseProject(
      exampleText('sat3_to_col3') +
        '\ngadget k4 : col3 { ports { a. } facts { node(a;b;c;d). edge(a,b). edge(a,c). edge(a,d). edge(b,c). edge(b,d). edge(c,d). } }',
    );
    const r = await computeRelation(q, getBlock(q, 'k4', 'gadget')!, engine);
    expect(r).toMatchObject({ status: 'ok', relation: { rows: [] } });
  });

  it('reports Unknown on a timeout and on the row limit', async () => {
    const q = parseProject(`gadgetlab 1
problem p { instance { h(elem). q(elem). } witness { } encoding {
  1 { in(P,H) : h(H) } 1 :- q(P). :- in(P,H), in(Q,H), P < Q. } }
gadget hard : p { ports { } facts { h(1..12). q(1..13). } }
gadget many : p { ports { a. } facts { h(a). q(a). } observe { { summary(x,X) : X = 1..10 }. } }`);
    const t = await computeRelation(q, getBlock(q, 'hard', 'gadget')!, engine, { timeoutMs: 300 });
    expect(t).toMatchObject({ status: 'unknown', message: 'no result within 0.3 s' });
    const m = await computeRelation(q, getBlock(q, 'many', 'gadget')!, engine, { rowLimit: 100 });
    expect(m).toMatchObject({ status: 'unknown', message: 'more than 100 rows (the table limit)' });
  });
});
