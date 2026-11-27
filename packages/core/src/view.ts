// View declarations (spec §3, "View declarations"): how the canvas draws the
// facts and witnesses of a problem. Every line is optional; predicates
// without a line get a default from their signature. A view never affects
// semantics, so its mistakes are warnings.
//
// The grammar read here (the spec gives it by example only):
//
//   line   ::= 'vertex' atom ['shape' SHAPE] '.'
//            | 'link'   atom ['undirected' | 'directed' | 'from' VAR 'to' VAR] ['label' label] '.'
//            | 'attr'   atom ['label' label] '.'
//            | 'paint'  atom ('fill' VAR ['palette' '{' {value ':' COLOUR '.'} '}'] | 'ring' | 'bold') '.'
//   atom   ::= name '(' VAR {',' VAR} ')'
//   label  ::= '(' VAR {',' VAR} ')' | (STRING | VAR)+
//   formula line (M15): 'formula' atom atom atom {atom} value value '.'
//            the clause, the literal, the variable predicates, the two signs
//   grid line (M16): 'grid' atom '.'   the predicate placing a cell at a row and column
import {
  diagAt,
  type PredDecl,
  type Problem,
  type ProjectDiagnostic,
  type SubBlock,
} from './model';
import { showTerm } from './term';
import { formulaSpecOf, type FormulaSpec } from './formulaView';
import { gridSpecOf, type GridSpec } from './gridView';

export const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'hexagon'] as const;
export type Shape = (typeof SHAPES)[number];

/**
 * The colours a palette may name (spec §9: colours are validated before they
 * reach the DOM). Each maps to a fixed hex value; `#rgb` and `#rrggbb` are
 * also accepted.
 */
export const COLOURS: Record<string, string> = {
  red: '#d9534f',
  green: '#3c9d5b',
  blue: '#3b7dd8',
  yellow: '#e0b400',
  orange: '#e8833a',
  purple: '#8e5bc4',
  pink: '#d96aa7',
  cyan: '#2aa5b8',
  teal: '#1f8f84',
  brown: '#96633c',
  grey: '#8a8f98',
  gray: '#8a8f98',
  black: '#222222',
  white: '#ffffff',
};

/** Colours given to sort values that no palette names, in order. */
export const DEFAULT_PALETTE = [
  COLOURS.red!,
  COLOURS.green!,
  COLOURS.blue!,
  COLOURS.yellow!,
  COLOURS.purple!,
  COLOURS.orange!,
  COLOURS.cyan!,
  COLOURS.pink!,
  COLOURS.brown!,
  COLOURS.grey!,
];

/** A validated colour as a hex string, or undefined. */
export function colourOf(name: string): string | undefined {
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(name)) return name.toLowerCase();
  const key = name.toLowerCase();
  return Object.hasOwn(COLOURS, key) ? COLOURS[key] : undefined;
}

/** A piece of a label: fixed text, or the value of an argument (0-based). */
export type LabelPart = { text: string } | { arg: number };

interface RuleBase {
  pred: string;
  arity: number;
  /** True if the predicate is in the witness signature (drawn as an overlay). */
  witness: boolean;
  /** True if no view line was written for the predicate. */
  byDefault: boolean;
}

export interface VertexRule extends RuleBase {
  kind: 'vertex';
  /** The `elem` argument that is the vertex. */
  elem: number;
  shape: Shape;
  /** Shown beside the vertex when the predicate has further arguments. */
  label: LabelPart[];
}

export interface LinkRule extends RuleBase {
  kind: 'link';
  from: number;
  to: number;
  directed: boolean;
  label: LabelPart[];
}

export interface AttrRule extends RuleBase {
  kind: 'attr';
  elem: number;
  label: LabelPart[];
}

export interface HyperRule extends RuleBase {
  kind: 'hyper';
  /** The `elem` arguments, in argument order. */
  elems: number[];
  label: LabelPart[];
}

export interface PaintRule extends RuleBase {
  kind: 'paint';
  style: 'fill' | 'ring' | 'bold';
  /** The `elem` arguments painted: one for a vertex, two for a link. */
  elems: number[];
  /** For `fill`: the argument whose value picks the colour. */
  value?: number;
  /** For `fill`: value text to hex colour. */
  palette: Record<string, string>;
}

/** A predicate with no `elem` argument: listed in the fact table only. */
export interface GlobalRule extends RuleBase {
  kind: 'global';
}

export type ViewRule = VertexRule | LinkRule | AttrRule | HyperRule | PaintRule | GlobalRule;

export interface ViewSpec {
  /** One rule per predicate of the instance and witness signatures, by `name/arity`. */
  rules: Map<string, ViewRule>;
  /** The formula view (M15), when a `formula` line declares one. */
  formula?: FormulaSpec;
  /** The grid view (M16), when a `grid` line declares one. */
  grid?: GridSpec;
  diagnostics: ProjectDiagnostic[];
}

const sigKey = (name: string, arity: number) => `${name}/${arity}`;
const elemArgs = (d: PredDecl) => d.args.flatMap((a, k) => (a === 'elem' ? [k] : []));
const otherArgs = (d: PredDecl) => d.args.flatMap((a, k) => (a === 'elem' ? [] : [k]));

function valueLabel(d: PredDecl, withName: boolean): LabelPart[] {
  const others = otherArgs(d);
  const parts: LabelPart[] = [];
  if (withName) parts.push({ text: others.length ? `${d.name} ` : d.name });
  others.forEach((k, i) => {
    if (i) parts.push({ text: ',' });
    parts.push({ arg: k });
  });
  return parts;
}

/** The default palette of a sort: its values in declaration order. */
function sortPalette(problem: Problem, sort: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const values = sort ? (problem.sorts.get(sort) ?? []) : [];
  values.forEach((v, k) => {
    out[showTerm(v)] = DEFAULT_PALETTE[k % DEFAULT_PALETTE.length]!;
  });
  return out;
}

/** The default rule of a predicate (spec §3, "Default rules when no line applies"). */
export function defaultRule(problem: Problem, d: PredDecl, witness: boolean): ViewRule {
  const base = { pred: d.name, arity: d.args.length, witness, byDefault: true };
  const elems = elemArgs(d);
  const others = otherArgs(d);
  if (elems.length === 0) return { ...base, kind: 'global' };
  if (witness) {
    // witness atoms are an overlay on the elements the facts define
    if (elems.length === 1 && others.length === 0)
      return { ...base, kind: 'paint', style: 'ring', elems, palette: {} };
    if (elems.length === 1 && others.length === 1 && d.args[others[0]!] !== 'int') {
      return {
        ...base,
        kind: 'paint',
        style: 'fill',
        elems,
        value: others[0]!,
        palette: sortPalette(problem, d.args[others[0]!]),
      };
    }
    if (elems.length === 1)
      return { ...base, kind: 'attr', elem: elems[0]!, label: valueLabel(d, true) };
    if (elems.length === 2 && others.length === 0)
      return { ...base, kind: 'paint', style: 'bold', elems, palette: {} };
  }
  if (elems.length === 1 && others.length === 0)
    return { ...base, kind: 'vertex', elem: elems[0]!, shape: 'circle', label: [] };
  if (elems.length === 1)
    return { ...base, kind: 'attr', elem: elems[0]!, label: valueLabel(d, true) };
  if (elems.length === 2) {
    return {
      ...base,
      kind: 'link',
      from: elems[0]!,
      to: elems[1]!,
      directed: true,
      label: valueLabel(d, false),
    };
  }
  return { ...base, kind: 'hyper', elems, label: valueLabel(d, true) };
}

interface Tok {
  k: 'id' | 'var' | 'str' | 'p';
  v: string;
  /** Offsets into the view body. */
  start: number;
  end: number;
}

function tokenize(text: string, from: number, to: number): Tok[] | { at: number } {
  const toks: Tok[] = [];
  let i = from;
  while (i < to) {
    const c = text[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (c === '%') {
      // comments were blanked in the masked text, which the caller splits on;
      // here they are skipped again because labels are read from the raw text
      if (text[i + 1] === '*') {
        const e = text.indexOf('*%', i + 2);
        i = e < 0 || e >= to ? to : e + 2;
      } else {
        const e = text.indexOf('\n', i);
        i = e < 0 || e >= to ? to : e;
      }
    } else if (c === '"') {
      let j = i + 1;
      let v = '';
      while (j < to && text[j] !== '"') {
        if (text[j] === '\\') {
          v += text[j + 1] ?? '';
          j += 2;
        } else v += text[j++];
      }
      if (j >= to) return { at: i };
      toks.push({ k: 'str', v, start: i, end: j + 1 });
      i = j + 1;
    } else if (/[A-Za-z_#0-9]/.test(c)) {
      let j = i + 1;
      while (j < to && /[A-Za-z0-9_']/.test(text[j]!)) j++;
      const v = text.slice(i, j);
      toks.push({ k: /^_*[A-Z]/.test(v) ? 'var' : 'id', v, start: i, end: j });
      i = j;
    } else {
      toks.push({ k: 'p', v: c, start: i, end: i + 1 });
      i++;
    }
  }
  return toks;
}

/** Splits a view body at full stops outside braces and parentheses. */
function splitLines(masked: string): [number, number, boolean][] {
  const out: [number, number, boolean][] = [];
  let depth = 0;
  let start = 0;
  for (let k = 0; k < masked.length; k++) {
    const c = masked[k];
    if (c === '{' || c === '(') depth++;
    else if (c === '}' || c === ')') depth--;
    else if (c === '.' && depth === 0) {
      out.push([start, k, true]);
      start = k + 1;
    }
  }
  if (masked.slice(start).trim() !== '') out.push([start, masked.length, false]);
  return out;
}

class LineError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
  ) {
    super(message);
  }
}

class LineParser {
  private p = 0;
  constructor(
    private readonly toks: Tok[],
    private readonly lineStart: number,
    private readonly lineEnd: number,
  ) {}

  peek(): Tok | undefined {
    return this.toks[this.p];
  }
  next(): Tok | undefined {
    return this.toks[this.p++];
  }
  atEnd(): boolean {
    return this.p >= this.toks.length;
  }
  fail(message: string, t: Tok | undefined = this.peek()): never {
    throw new LineError(message, t?.start ?? this.lineStart, t?.end ?? this.lineEnd);
  }
  isWord(v: string): boolean {
    const t = this.peek();
    return t?.k === 'id' && t.v === v;
  }
  isP(v: string): boolean {
    const t = this.peek();
    return t?.k === 'p' && t.v === v;
  }
  expectP(v: string): Tok {
    if (!this.isP(v)) this.fail(`expected \`${v}\``);
    return this.next()!;
  }
  word(what: string): Tok {
    const t = this.peek();
    if (t?.k !== 'id') this.fail(`expected ${what}`);
    return this.next()!;
  }
  variable(): Tok {
    const t = this.peek();
    if (t?.k !== 'var') this.fail('expected a variable');
    return this.next()!;
  }
  /** The tokens up to the brace matching the `{` just read. */
  braceBody(): Tok[] {
    const out: Tok[] = [];
    let depth = 1;
    for (;;) {
      const t = this.next();
      if (!t) this.fail('`{` is never closed');
      if (t.k === 'p' && t.v === '{') depth++;
      if (t.k === 'p' && t.v === '}' && --depth === 0) return out;
      out.push(t);
    }
  }
}

function parseLine(
  problem: Problem,
  decls: Map<string, { decl: PredDecl; witness: boolean }>,
  lp: LineParser,
): ViewRule {
  const kw = lp.word('`vertex`, `link`, `attr` or `paint`');
  if (!['vertex', 'link', 'attr', 'paint'].includes(kw.v))
    lp.fail(
      `unknown view declaration \`${kw.v}\`; expected \`vertex\`, \`link\`, \`attr\` or \`paint\``,
      kw,
    );
  const name = lp.word('a predicate, such as `node(X)`');
  const vars: Tok[] = [];
  if (lp.isP('(')) {
    lp.next();
    for (;;) {
      vars.push(lp.variable());
      if (lp.isP(',')) lp.next();
      else break;
    }
    lp.expectP(')');
  }
  const found = decls.get(sigKey(name.v, vars.length));
  if (!found)
    lp.fail(
      `\`${name.v}/${vars.length}\` is not in the instance or witness signature of problem \`${problem.name}\``,
      name,
    );
  const { decl, witness } = found;
  const names = vars.map((v) => v.v);
  if (new Set(names).size !== names.length)
    lp.fail('the variables of a view line must be distinct', name);
  const argOf = (t: Tok): number => {
    const k = names.indexOf(t.v);
    if (k < 0) lp.fail(`\`${t.v}\` is not a variable of \`${name.v}\``, t);
    return k;
  };
  const elemOf = (t: Tok): number => {
    const k = argOf(t);
    if (decl.args[k] !== 'elem') lp.fail(`\`${t.v}\` is not an \`elem\` argument`, t);
    return k;
  };
  const label = (): LabelPart[] => {
    const parts: LabelPart[] = [];
    if (lp.isP('(')) {
      lp.next();
      for (;;) {
        if (parts.length) parts.push({ text: ',' });
        parts.push({ arg: argOf(lp.variable()) });
        if (lp.isP(',')) lp.next();
        else break;
      }
      lp.expectP(')');
      return parts;
    }
    for (;;) {
      const t = lp.peek();
      if (t?.k === 'str') parts.push({ text: lp.next()!.v });
      else if (t?.k === 'var') parts.push({ arg: argOf(lp.next()!) });
      else break;
    }
    if (!parts.length) lp.fail('expected a label: strings and variables, or `(X, Y)`');
    return parts;
  };
  const base = { pred: decl.name, arity: decl.args.length, witness, byDefault: false };
  const elems = elemArgs(decl);
  let rule: ViewRule;
  switch (kw.v) {
    case 'vertex': {
      if (elems.length !== 1) lp.fail('a vertex predicate has exactly one `elem` argument', name);
      let shape: Shape = 'circle';
      if (lp.isWord('shape')) {
        lp.next();
        const s = lp.word(`a shape: ${SHAPES.join(', ')}`);
        if (!(SHAPES as readonly string[]).includes(s.v))
          lp.fail(`unknown shape \`${s.v}\`; the shapes are ${SHAPES.join(', ')}`, s);
        shape = s.v as Shape;
      }
      rule = { ...base, kind: 'vertex', elem: elems[0]!, shape, label: valueLabel(decl, false) };
      break;
    }
    case 'link': {
      let from = elems[0]!;
      let to = elems[1]!;
      let directed = true;
      if (lp.isWord('from')) {
        lp.next();
        from = elemOf(lp.variable());
        if (!lp.isWord('to')) lp.fail('expected `to`');
        lp.next();
        to = elemOf(lp.variable());
        if (from === to) lp.fail('a link joins two different arguments', name);
      } else {
        if (elems.length !== 2) {
          lp.fail(
            'a link predicate has two `elem` arguments; with more, name the ends with `from X to Y`',
            name,
          );
        }
        if (lp.isWord('undirected')) {
          lp.next();
          directed = false;
        } else if (lp.isWord('directed')) lp.next();
      }
      const lab = lp.isWord('label') ? (lp.next(), label()) : labelExcluding(decl, [from, to]);
      rule = { ...base, kind: 'link', from, to, directed, label: lab };
      break;
    }
    case 'attr': {
      if (elems.length !== 1)
        lp.fail('an attribute predicate has exactly one `elem` argument', name);
      const lab = lp.isWord('label') ? (lp.next(), label()) : valueLabel(decl, true);
      rule = { ...base, kind: 'attr', elem: elems[0]!, label: lab };
      break;
    }
    default: {
      if (elems.length !== 1 && elems.length !== 2)
        lp.fail('a painted predicate has one `elem` argument (a vertex) or two (a link)', name);
      const style = lp.word('`fill`, `ring` or `bold`');
      if (style.v === 'ring' || style.v === 'bold') {
        rule = { ...base, kind: 'paint', style: style.v, elems, palette: {} };
        break;
      }
      if (style.v !== 'fill') lp.fail('expected `fill`, `ring` or `bold`', style);
      const v = lp.variable();
      const value = argOf(v);
      if (decl.args[value] === 'elem') lp.fail(`\`${v.v}\` is an element, not a value`, v);
      const palette = sortPalette(problem, decl.args[value]);
      if (lp.isWord('palette')) {
        lp.next();
        lp.expectP('{');
        const body = lp.braceBody();
        let k = 0;
        while (k < body.length) {
          const val = body[k]!;
          const colon = body[k + 1];
          const col = body[k + 2];
          const dot = body[k + 3];
          if (!(colon?.k === 'p' && colon.v === ':') || !col)
            lp.fail('expected palette entries such as `r: red.`', val);
          if (!(dot?.k === 'p' && dot.v === '.'))
            lp.fail('expected `.` after a palette entry', col);
          const hex = colourOf(col.v);
          if (!hex) {
            lp.fail(
              `unknown colour \`${col.v}\`; use ${Object.keys(COLOURS)
                .filter((c) => c !== 'gray')
                .join(', ')}, or a hex colour such as #a0c4ff`,
              col,
            );
          }
          palette[val.v] = hex;
          k += 4;
        }
      }
      rule = { ...base, kind: 'paint', style: 'fill', elems, value, palette };
    }
  }
  if (!lp.atEnd()) lp.fail(`unexpected \`${lp.peek()!.v}\``);
  return rule;
}

function labelExcluding(d: PredDecl, skip: number[]): LabelPart[] {
  const parts: LabelPart[] = [];
  d.args.forEach((_, k) => {
    if (skip.includes(k)) return;
    if (parts.length) parts.push({ text: ',' });
    parts.push({ arg: k });
  });
  return parts;
}

const cache = new WeakMap<Problem, ViewSpec>();

/** The view of a problem: its `view` lines, completed with defaults. Cached per problem object. */
export function viewOf(problem: Problem): ViewSpec {
  let v = cache.get(problem);
  if (!v) cache.set(problem, (v = parseView(problem)));
  return v;
}

export function parseView(problem: Problem): ViewSpec {
  const decls = new Map<string, { decl: PredDecl; witness: boolean }>();
  for (const d of problem.instanceSig)
    decls.set(sigKey(d.name, d.args.length), { decl: d, witness: false });
  for (const d of problem.witnessSig)
    if (!decls.has(sigKey(d.name, d.args.length)))
      decls.set(sigKey(d.name, d.args.length), { decl: d, witness: true });
  const rules = new Map<string, ViewRule>();
  const diagnostics: ProjectDiagnostic[] = [];
  let formula: FormulaSpec | undefined;
  let grid: GridSpec | undefined;
  const sub: SubBlock | undefined = problem.subs.find((s) => s.name === 'view');
  if (sub) {
    const warn = (start: number, end: number, message: string) =>
      diagnostics.push(
        diagAt(sub.file, sub.bodyStart + start, sub.bodyStart + end, 'warning', message, {
          block: problem.name,
          source: 'lint',
        }),
      );
    for (const [a, b, terminated] of splitLines(sub.masked)) {
      let s = a;
      while (s < b && /\s/.test(sub.masked[s]!)) s++;
      if (s >= b) continue;
      let e = b;
      while (e > s && /\s/.test(sub.masked[e - 1]!)) e--;
      if (!terminated) {
        warn(s, e, 'expected `.` at the end of the view line');
        continue;
      }
      const toks = tokenize(sub.body, s, e);
      if (!Array.isArray(toks)) {
        warn(toks.at, e, 'unterminated string');
        continue;
      }
      const lp = new LineParser(toks, s, e);
      if (lp.isWord('grid')) {
        const r = parseGridLine(problem, toks);
        if (typeof r === 'string') warn(s, e, `view: ${r}`);
        else if (grid) warn(s, e, 'view: only one `grid` line is allowed; this one is ignored');
        else grid = r;
        continue;
      }
      if (lp.isWord('formula')) {
        const r = parseFormulaLine(problem, toks);
        if (typeof r === 'string') warn(s, e, `view: ${r}`);
        else if (formula)
          warn(s, e, 'view: only one `formula` line is allowed; this one is ignored');
        else formula = r;
        continue;
      }
      try {
        const rule = parseLine(problem, decls, lp);
        const key = sigKey(rule.pred, rule.arity);
        if (rules.has(key)) warn(s, e, `\`${key}\` already has a view line; this one is ignored`);
        else rules.set(key, rule);
      } catch (err) {
        if (!(err instanceof LineError)) throw err;
        warn(err.start, err.end, `view: ${err.message}`);
      }
    }
  }
  for (const [key, { decl, witness }] of decls)
    if (!rules.has(key)) rules.set(key, defaultRule(problem, decl, witness));
  return { rules, diagnostics, ...(formula ? { formula } : {}), ...(grid ? { grid } : {}) };
}

/** `grid coord(C,I,J).`: the predicate that places a cell at a row and a column. */
function parseGridLine(problem: Problem, toks: Tok[]): GridSpec | string {
  const name = toks[1];
  if (name?.k !== 'id' || !(toks[2]?.k === 'p' && toks[2].v === '('))
    return 'expected `grid coord(C,I,J).`';
  const vars: string[] = [];
  let k = 3;
  for (;;) {
    const v = toks[k];
    if (v?.k !== 'var') return 'expected a variable in the grid atom';
    vars.push(v.v);
    const sep = toks[k + 1];
    k += 2;
    if (sep?.k === 'p' && sep.v === ')') break;
    if (!(sep?.k === 'p' && sep.v === ',')) return 'expected `,` or `)` in the grid atom';
  }
  if (k < toks.length) return `unexpected \`${toks[k]!.v}\` after the grid atom`;
  return gridSpecOf(problem, { name: name.v, vars });
}

/** `formula clause(C) lit(C,I,X,S) var(X) pos neg.`: atoms, then the two sign values. */
function parseFormulaLine(problem: Problem, toks: Tok[]): FormulaSpec | string {
  const atoms: { name: string; vars: string[] }[] = [];
  const values: string[] = [];
  let k = 1;
  while (k < toks.length) {
    const t = toks[k]!;
    if (t.k !== 'id') return `unexpected \`${t.v}\` in the formula line`;
    const open = toks[k + 1];
    if (open?.k === 'p' && open.v === '(') {
      if (values.length) return 'the sign values come after every atom';
      const vars: string[] = [];
      k += 2;
      for (;;) {
        const v = toks[k];
        if (v?.k !== 'var') return 'expected a variable in an atom of the formula line';
        vars.push(v.v);
        const sep = toks[k + 1];
        k += 2;
        if (sep?.k === 'p' && sep.v === ')') break;
        if (!(sep?.k === 'p' && sep.v === ',')) return 'expected `,` or `)` in an atom';
      }
      atoms.push({ name: t.v, vars });
    } else {
      values.push(t.v);
      k++;
    }
  }
  return formulaSpecOf(problem, atoms, values);
}

/** The text of a label for the arguments of a ground atom. */
export function labelText(parts: LabelPart[], args: string[]): string {
  return parts.map((p) => ('text' in p ? p.text : (args[p.arg] ?? ''))).join('');
}
