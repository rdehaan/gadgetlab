import { describe, expect, it } from 'vitest';
import { colourOf, getBlock, parseProject, parseView, viewOf, type Problem } from '../src/index';
import { example } from './helpers';

function problem(body: string): Problem {
  const p = parseProject(`gadgetlab 1\nproblem p {\n${body}\n}\n`);
  return getBlock(p, 'p', 'problem')!;
}

const SIG = `
  sorts { color = {r, g, b}. sign = {pos, neg}. }
  instance { node(elem). clause(elem). edge(elem, elem). prec(elem, elem).
             lit(elem, int, elem, sign). dur(elem, int). tri(elem, elem, elem). budget(int). }
  witness { col(elem, color). in(elem). pick(elem, elem). start(elem, int). }
  encoding { }`;

describe('view declarations', () => {
  it('reads the example of the specification', () => {
    const v = parseView(
      problem(`${SIG}
  view {
    vertex node(X)      shape circle.
    vertex clause(X)    shape square.
    link   edge(X,Y)    undirected.
    link   prec(X,Y)    directed.
    link   lit(C,I,X,S) from C to X label (I,S).
    attr   dur(X,D)     label "d=" D.
    paint  col(X,C)     fill C palette { r: red. g: green. b: #0000FF. }.
    paint  in(X)        ring.
    paint  pick(X,Y)    bold.
  }`),
    );
    expect(v.diagnostics).toEqual([]);
    expect(v.rules.get('clause/1')).toMatchObject({ kind: 'vertex', shape: 'square' });
    expect(v.rules.get('edge/2')).toMatchObject({ kind: 'link', directed: false, from: 0, to: 1 });
    expect(v.rules.get('prec/2')).toMatchObject({ kind: 'link', directed: true });
    expect(v.rules.get('lit/4')).toMatchObject({
      kind: 'link',
      from: 0,
      to: 2,
      label: [{ arg: 1 }, { text: ',' }, { arg: 3 }],
    });
    expect(v.rules.get('dur/2')).toMatchObject({
      kind: 'attr',
      label: [{ text: 'd=' }, { arg: 1 }],
    });
    expect(v.rules.get('col/2')).toMatchObject({
      kind: 'paint',
      style: 'fill',
      value: 1,
      witness: true,
      palette: { r: colourOf('red'), g: colourOf('green'), b: '#0000ff' },
    });
    expect(v.rules.get('in/1')).toMatchObject({ kind: 'paint', style: 'ring' });
    expect(v.rules.get('pick/2')).toMatchObject({ kind: 'paint', style: 'bold', elems: [0, 1] });
  });

  it('derives defaults from the signature', () => {
    const v = parseView(problem(SIG));
    expect(v.rules.get('node/1')).toMatchObject({
      kind: 'vertex',
      shape: 'circle',
      byDefault: true,
    });
    expect(v.rules.get('edge/2')).toMatchObject({ kind: 'link', directed: true });
    expect(v.rules.get('lit/4')).toMatchObject({ kind: 'link', from: 0, to: 2 });
    expect(v.rules.get('dur/2')).toMatchObject({ kind: 'attr', elem: 0 });
    expect(v.rules.get('tri/3')).toMatchObject({ kind: 'hyper', elems: [0, 1, 2] });
    expect(v.rules.get('budget/1')).toMatchObject({ kind: 'global' });
    // witness atoms are an overlay
    expect(v.rules.get('col/2')).toMatchObject({ kind: 'paint', style: 'fill', value: 1 });
    expect(v.rules.get('in/1')).toMatchObject({ kind: 'paint', style: 'ring' });
    expect(v.rules.get('pick/2')).toMatchObject({ kind: 'paint', style: 'bold' });
    expect(v.rules.get('start/2')).toMatchObject({ kind: 'attr' });
  });

  it('reports mistakes as warnings at their position and keeps the default', () => {
    const p = problem(`${SIG}
  view {
    vertex node(X) shape blob.
    link dur(X,D).
    paint col(X,C) fill C palette { r: javascript. }.
    frame node(X).
    vertex nope(X).
    vertex clause(X) shape square.
    vertex clause(X) shape circle.
    attr dur(X,D) label "<b>" D
  }`);
    const v = parseView(p);
    expect(v.diagnostics.map((d) => [d.severity, d.line, d.message])).toMatchInlineSnapshot(`
      [
        [
          "warning",
          10,
          "view: unknown shape \`blob\`; the shapes are circle, square, diamond, triangle, hexagon",
        ],
        [
          "warning",
          11,
          "view: a link predicate has two \`elem\` arguments; with more, name the ends with \`from X to Y\`",
        ],
        [
          "warning",
          12,
          "view: unknown colour \`javascript\`; use red, green, blue, yellow, orange, purple, pink, cyan, teal, brown, grey, black, white, or a hex colour such as #a0c4ff",
        ],
        [
          "warning",
          13,
          "view: unknown view declaration \`frame\`; expected \`vertex\`, \`link\`, \`attr\` or \`paint\`",
        ],
        [
          "warning",
          14,
          "view: \`nope/1\` is not in the instance or witness signature of problem \`p\`",
        ],
        [
          "warning",
          16,
          "\`clause/1\` already has a view line; this one is ignored",
        ],
        [
          "warning",
          17,
          "expected \`.\` at the end of the view line",
        ],
      ]
    `);
    expect(v.rules.get('node/1')).toMatchObject({
      kind: 'vertex',
      shape: 'circle',
      byDefault: true,
    });
    expect(v.rules.get('clause/1')).toMatchObject({ shape: 'square' });
  });

  it('only lets validated colours through', () => {
    expect(colourOf('red')).toMatch(/^#[0-9a-f]{6}$/);
    expect(colourOf('#ABC')).toBe('#abc');
    expect(colourOf('url(x)')).toBeUndefined();
    expect(colourOf('#12345')).toBeUndefined();
    expect(colourOf('constructor')).toBeUndefined();
  });

  it('reads the view of the worked example', () => {
    const col3 = getBlock(example('sat3_to_col3'), 'col3', 'problem')!;
    const v = viewOf(col3);
    expect(v.diagnostics).toEqual([]);
    expect(viewOf(col3)).toBe(v);
    expect(v.rules.get('edge/2')).toMatchObject({ kind: 'link', directed: false });
  });
});
