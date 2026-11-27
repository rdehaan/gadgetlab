// The formula parser (spec §3, parser 4; grammar in spec §4).
//
//   formula  ::= ('forall' | 'exists') Var {',' Var} 'in' domain ':' formula
//              | formula ('<->' | '->' | '|' | '&') formula
//              | '!' formula  |  '(' formula ')'
//              | ('sat' | 'forced' | 'qsat') '(' literals ')'
//              | term ('=' | '!=' | '<' | '<=' | '>' | '>=') term
//   term     ::= … | 'count' '(' literals ')'   % the number of solutions satisfying the literals
//   domain   ::= '{' term {',' term} '}'  |  term '..' term  |  sortname
//
// Precedence, from tightest: `!`, `&`, `|`, `->` (right-associative), `<->`,
// quantifiers (whose body extends as far as possible). Literals are clingo
// body literals: they are split at top-level commas and kept as text, except
// that a literal of the form `[not [not]] atom` is also parsed, so that
// interface-only queries can be answered from the relation table.
//
// Every position is an offset into the source file, so errors and later
// diagnostics point at the user's own text.
import type { SourceFile } from './source';
import { splitTopLevel } from './source';
import { compareTerms, fun, num, showTerm, type Term } from './term';

/** A term of the formula language: a ground term pattern with variables and integer arithmetic. */
export type FTerm =
  | { t: 'var'; name: string; start: number; end: number }
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  /** Constants and functions; tuples have the name ''. */
  | { t: 'fun'; name: string; args: FTerm[] }
  | { t: 'arith'; op: '+' | '-' | '*'; l: FTerm; r: FTerm }
  | { t: 'minus'; x: FTerm }
  /** `count(literals)`: the number of solutions, projected to the witness signature, satisfying the literals. */
  | { t: 'count'; literals: Literal[]; start: number; end: number };

export interface VarRef {
  name: string;
  start: number;
  end: number;
}

export type Domain =
  | { kind: 'set'; items: FTerm[]; start: number; end: number }
  | { kind: 'range'; lo: FTerm; hi: FTerm; start: number; end: number }
  | { kind: 'sort'; name: string; start: number; end: number };

export interface Literal {
  /** The literal as written, comments removed and trimmed. */
  text: string;
  start: number;
  end: number;
  /** Number of leading `not`s (0, 1 or 2) when `atom` is set. */
  neg: 0 | 1 | 2;
  /** Set when the literal is `[not [not]] atom`, with no anonymous variable. */
  atom?: FTerm;
  /** Variable occurrences, as offsets into `text`, for substitution. */
  vars: { name: string; at: number; len: number; start: number; end: number; inBraces: boolean }[];
}

export type CmpOp = '=' | '!=' | '<' | '<=' | '>' | '>=';
export type QueryKind = 'sat' | 'forced' | 'qsat';

export type Formula =
  | {
      f: 'quant';
      q: 'forall' | 'exists';
      vars: VarRef[];
      domain: Domain;
      body: Formula;
      start: number;
      end: number;
    }
  | { f: 'bin'; op: '<->' | '->' | '|' | '&'; l: Formula; r: Formula; start: number; end: number }
  | { f: 'not'; x: Formula; start: number; end: number }
  | { f: 'query'; kind: QueryKind; literals: Literal[]; start: number; end: number }
  | { f: 'cmp'; op: CmpOp; l: FTerm; r: FTerm; start: number; end: number };

export class FormulaError extends Error {
  constructor(
    readonly start: number,
    readonly end: number,
    message: string,
  ) {
    super(message);
  }
}

type Tok =
  | { k: 'id' | 'var' | 'int' | 'str' | 'p'; v: string; start: number; end: number }
  | { k: 'end'; v: ''; start: number; end: number };

const PUNCT = [
  '<->',
  '->',
  '!=',
  '<=',
  '>=',
  '..',
  '<',
  '>',
  '=',
  '!',
  '&',
  '|',
  '(',
  ')',
  '{',
  '}',
  ',',
  ':',
  '+',
  '-',
  '*',
  ';',
];
const CMP_OPS: readonly string[] = ['=', '!=', '<', '<=', '>', '>='];

/** Tokenises masked file text in [from, to). Strings take their value from the original text. */
function tokenize(file: SourceFile, from: number, to: number): Tok[] {
  const m = file.masked;
  const toks: Tok[] = [];
  let i = from;
  const re = (r: RegExp) => {
    r.lastIndex = i;
    const x = r.exec(m);
    return x && x.index === i && i + x[0].length <= to ? x[0] : undefined;
  };
  while (i < to) {
    const c = m[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    let w: string | undefined;
    if ((w = re(/_*[a-z][A-Za-z0-9_']*/y)))
      toks.push({ k: 'id', v: w, start: i, end: i + w.length });
    else if ((w = re(/_*[A-Z][A-Za-z0-9_']*|_/y)))
      toks.push({ k: 'var', v: w, start: i, end: i + w.length });
    else if ((w = re(/[0-9]+/y))) toks.push({ k: 'int', v: w, start: i, end: i + w.length });
    else if ((w = re(/#[a-z]+/y))) toks.push({ k: 'id', v: w, start: i, end: i + w.length });
    else if (c === '"') {
      const close = m.indexOf('"', i + 1);
      if (close < 0 || close >= to) throw new FormulaError(i, to, 'unterminated string');
      w = m.slice(i, close + 1);
      toks.push({ k: 'str', v: file.text.slice(i + 1, close), start: i, end: close + 1 });
    } else {
      w = PUNCT.find((p) => m.startsWith(p, i) && i + p.length <= to);
      if (!w) throw new FormulaError(i, i + 1, `unexpected \`${c}\` in a formula`);
      toks.push({ k: 'p', v: w, start: i, end: i + w.length });
    }
    i += w.length;
  }
  toks.push({ k: 'end', v: '', start: to, end: to });
  return toks;
}

/** The original text of [from, to) with comments replaced by spaces (strings kept). */
export function stripComments(file: SourceFile, from: number, to: number): string {
  let out = '';
  let inString = false;
  for (let k = from; k < to; k++) {
    const mc = file.masked[k]!;
    const tc = file.text[k]!;
    if (mc === '"') inString = !inString;
    out += !inString && mc !== tc ? (tc === '\n' ? '\n' : ' ') : tc;
  }
  return out;
}

const describe = (t: Tok) => (t.k === 'end' ? 'the end of the formula' : `\`${t.v}\``);

class Parser {
  private p = 0;
  constructor(
    private readonly file: SourceFile,
    private readonly toks: Tok[],
    /** `count(…)` is a term of formulas only: not of domains, and not inside literals. */
    private readonly countAllowed = false,
  ) {}

  private peek(ahead = 0): Tok {
    return this.toks[Math.min(this.p + ahead, this.toks.length - 1)]!;
  }
  private next(): Tok {
    const t = this.peek();
    if (this.p < this.toks.length - 1) this.p++;
    return t;
  }
  private isP(v: string, ahead = 0): boolean {
    const t = this.peek(ahead);
    return t.k === 'p' && t.v === v;
  }
  private expectP(v: string, what = `\`${v}\``): Tok {
    const t = this.peek();
    if (!(t.k === 'p' && t.v === v))
      throw new FormulaError(t.start, t.end, `expected ${what}, found ${describe(t)}`);
    return this.next();
  }
  private fail(t: Tok, msg: string): never {
    throw new FormulaError(t.start, t.end, msg);
  }

  atEnd(): boolean {
    return this.peek().k === 'end';
  }
  expectEnd(): void {
    const t = this.peek();
    if (t.k !== 'end') this.fail(t, `unexpected ${describe(t)}`);
  }

  formula(): Formula {
    return this.iff();
  }

  private iff(): Formula {
    let l = this.imp();
    while (this.isP('<->')) {
      this.next();
      const r = this.imp();
      l = { f: 'bin', op: '<->', l, r, start: l.start, end: r.end };
    }
    return l;
  }

  private imp(): Formula {
    const l = this.or();
    if (!this.isP('->')) return l;
    this.next();
    const r = this.imp();
    return { f: 'bin', op: '->', l, r, start: l.start, end: r.end };
  }

  private or(): Formula {
    let l = this.and();
    while (this.isP('|')) {
      this.next();
      const r = this.and();
      l = { f: 'bin', op: '|', l, r, start: l.start, end: r.end };
    }
    return l;
  }

  private and(): Formula {
    let l = this.unary();
    while (this.isP('&')) {
      this.next();
      const r = this.unary();
      l = { f: 'bin', op: '&', l, r, start: l.start, end: r.end };
    }
    return l;
  }

  private unary(): Formula {
    if (this.isP('!')) {
      const t = this.next();
      const x = this.unary();
      return { f: 'not', x, start: t.start, end: x.end };
    }
    return this.primary();
  }

  private primary(): Formula {
    const t = this.peek();
    const after = this.peek(1);
    if (
      t.k === 'id' &&
      (t.v === 'forall' || t.v === 'exists') &&
      !(after.k === 'p' && CMP_OPS.includes(after.v))
    )
      return this.quant();
    if (t.k === 'id' && (t.v === 'sat' || t.v === 'forced' || t.v === 'qsat') && this.isP('(', 1))
      return this.query();
    if (this.isP('(')) {
      // either a parenthesised formula or a comparison starting with a tuple
      const save = this.p;
      try {
        return this.comparison();
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        this.p = save;
      }
      this.next();
      const inner = this.formula();
      const close = this.expectP(')', '`)`');
      return { ...inner, start: t.start, end: close.end };
    }
    if (t.k === 'end') this.fail(t, 'expected a formula, found the end of the formula');
    return this.comparison();
  }

  private quant(): Formula {
    const kw = this.next();
    const vars: VarRef[] = [];
    for (;;) {
      const v = this.next();
      if (v.k !== 'var' || v.v === '_') this.fail(v, `expected a variable, found ${describe(v)}`);
      vars.push({ name: v.v, start: v.start, end: v.end });
      if (!this.isP(',')) break;
      this.next();
    }
    const kin = this.next();
    if (!(kin.k === 'id' && kin.v === 'in'))
      this.fail(kin, `expected \`in\`, found ${describe(kin)}`);
    const domain = this.domain();
    this.expectP(':', '`:` after the domain');
    const body = this.formula();
    return {
      f: 'quant',
      q: kw.v as 'forall' | 'exists',
      vars,
      domain,
      body,
      start: kw.start,
      end: body.end,
    };
  }

  domain(): Domain {
    const t = this.peek();
    if (this.isP('{')) {
      this.next();
      const items: FTerm[] = [];
      if (!this.isP('}')) {
        items.push(this.term());
        while (this.isP(',')) {
          this.next();
          items.push(this.term());
        }
      }
      const close = this.expectP('}', '`,` or `}` in the domain');
      return { kind: 'set', items, start: t.start, end: close.end };
    }
    const lo = this.term();
    if (this.isP('..')) {
      this.next();
      const hi = this.term();
      return { kind: 'range', lo, hi, start: t.start, end: this.toks[this.p - 1]!.end };
    }
    if (lo.t === 'fun' && lo.name !== '' && lo.args.length === 0)
      return { kind: 'sort', name: lo.name, start: t.start, end: t.end };
    this.fail(t, 'expected a domain: `{t1, …}`, `lo..hi` or a sort name');
  }

  private comparison(): Formula {
    const start = this.peek().start;
    const l = this.term();
    const op = this.peek();
    if (!(op.k === 'p' && CMP_OPS.includes(op.v)))
      this.fail(op, `expected a comparison (=, !=, <, <=, >, >=), found ${describe(op)}`);
    this.next();
    const r = this.term();
    return { f: 'cmp', op: op.v as CmpOp, l, r, start, end: this.toks[this.p - 1]!.end };
  }

  /** The token that closes `open`, the `(` after `kw`; moves past it. */
  private closing(open: Tok, kw: string): Tok {
    let depth = 1;
    let k = this.p;
    for (; k < this.toks.length; k++) {
      const t = this.toks[k]!;
      if (t.k === 'end') this.fail(open, `\`(\` of \`${kw}\` is never closed`);
      if (t.k === 'p' && (t.v === '(' || t.v === '{')) depth++;
      if (t.k === 'p' && (t.v === ')' || t.v === '}')) depth--;
      if (depth === 0) break;
    }
    const close = this.toks[k]!;
    this.p = k + 1;
    return close;
  }

  private query(): Formula {
    const kw = this.next();
    const open = this.next();
    const close = this.closing(open, kw.v);
    const literals = parseLiterals(this.file, open.end, close.start);
    return {
      f: 'query',
      kind: kw.v as QueryKind,
      literals,
      start: kw.start,
      end: close.end,
    };
  }

  // term := prod (('+' | '-') prod)* ; prod := unary ('*' unary)* ; unary := '-' unary | atom
  term(): FTerm {
    let l = this.prod();
    while (this.isP('+') || this.isP('-')) {
      const op = this.next().v as '+' | '-';
      l = { t: 'arith', op, l, r: this.prod() };
    }
    return l;
  }

  private prod(): FTerm {
    let l = this.unaryTerm();
    while (this.isP('*')) {
      this.next();
      l = { t: 'arith', op: '*', l, r: this.unaryTerm() };
    }
    return l;
  }

  private unaryTerm(): FTerm {
    if (this.isP('-')) {
      this.next();
      const x = this.unaryTerm();
      return x.t === 'num' ? { t: 'num', v: -x.v } : { t: 'minus', x };
    }
    return this.atom();
  }

  private atom(): FTerm {
    const t = this.next();
    switch (t.k) {
      case 'int':
        return { t: 'num', v: Number(t.v) };
      case 'str':
        return { t: 'str', v: t.v };
      case 'var':
        return { t: 'var', name: t.v, start: t.start, end: t.end };
      case 'id':
        if (t.v.startsWith('#')) this.fail(t, `unexpected \`${t.v}\` in a term`);
        if (t.v === 'count' && this.isP('(') && this.countAllowed) {
          const open = this.next();
          const close = this.closing(open, 'count');
          return {
            t: 'count',
            literals: parseLiterals(this.file, open.end, close.start),
            start: t.start,
            end: close.end,
          };
        }
        if (this.isP('(')) {
          this.next();
          return { t: 'fun', name: t.v, args: this.args() };
        }
        return { t: 'fun', name: t.v, args: [] };
      case 'p':
        if (t.v === '(') {
          const args = this.args(true);
          return args.length === 1 && !this.trailing ? args[0]! : { t: 'fun', name: '', args };
        }
        return this.fail(t, `expected a term, found ${describe(t)}`);
      case 'end':
        return this.fail(t, 'expected a term, found the end of the formula');
    }
  }

  private trailing = false;
  /** Arguments up to and including `)`. */
  private args(tuple = false): FTerm[] {
    const out: FTerm[] = [];
    this.trailing = false;
    if (this.isP(')')) {
      this.next();
      return out;
    }
    for (;;) {
      out.push(this.term());
      if (this.isP(',')) {
        this.next();
        if (tuple && this.isP(')')) {
          this.next();
          this.trailing = true;
          return out;
        }
        continue;
      }
      this.expectP(')', '`,` or `)`');
      this.trailing = false;
      return out;
    }
  }
}

/** Splits the literals of a query at top-level commas and classifies each. */
function parseLiterals(file: SourceFile, from: number, to: number): Literal[] {
  if (file.masked.slice(from, to).trim() === '') return [];
  const out: Literal[] = [];
  for (const [a0, b0] of splitTopLevel(file.masked, ',', from, to)) {
    let a = a0;
    let b = b0;
    while (a < b && /\s/.test(file.masked[a]!)) a++;
    while (b > a && /\s/.test(file.masked[b - 1]!)) b--;
    if (a === b) throw new FormulaError(a0, Math.max(b0, a0 + 1), 'empty literal');
    out.push(parseLiteral(file, a, b));
  }
  return out;
}

function parseLiteral(file: SourceFile, a: number, b: number): Literal {
  const text = stripComments(file, a, b);
  const toks = tokenize(file, a, b);
  const vars: Literal['vars'] = [];
  let depth = 0;
  for (const t of toks) {
    if (t.k === 'p' && t.v === '{') depth++;
    if (t.k === 'p' && t.v === '}') depth--;
    if (t.k === 'var')
      vars.push({
        name: t.v,
        at: t.start - a,
        len: t.end - t.start,
        start: t.start,
        end: t.end,
        inBraces: depth > 0,
      });
  }
  const lit: Literal = { text, start: a, end: b, neg: 0, vars };
  let k = 0;
  let neg = 0;
  while (neg < 2 && toks[k]?.k === 'id' && toks[k]!.v === 'not' && toks[k + 1]?.k !== 'end') {
    neg++;
    k++;
  }
  if (vars.some((v) => v.name === '_')) return lit;
  try {
    const p = new Parser(file, toks.slice(k));
    const atom = p.term();
    if (p.atEnd() && atom.t === 'fun' && atom.name !== '') {
      lit.atom = atom;
      lit.neg = neg as 0 | 1 | 2;
    }
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
  }
  return lit;
}

/** Parses the formula in [from, to) of a file. Throws FormulaError. */
export function parseFormula(file: SourceFile, from: number, to: number): Formula {
  const p = new Parser(file, tokenize(file, from, to), true);
  const f = p.formula();
  p.expectEnd();
  return f;
}

/** Parses a domain in [from, to) of a file, as in a property's `for` clause. Throws FormulaError. */
export function parseDomain(file: SourceFile, from: number, to: number): Domain {
  const p = new Parser(file, tokenize(file, from, to));
  const d = p.domain();
  p.expectEnd();
  return d;
}

// ---------------------------------------------------------------------------
// Evaluation of terms

export class EvalError extends Error {}

/** Values bound to formula variables, and parameter values for constants. */
export interface TermEnv {
  vars: ReadonlyMap<string, Term>;
  params: ReadonlyMap<string, number>;
}

/** Evaluates a formula term to a ground term. Parameter names become their values. */
export function evalTerm(x: FTerm, env: TermEnv): Term {
  switch (x.t) {
    case 'num':
      return num(x.v);
    case 'str':
      return { t: 'str', v: x.v };
    case 'var': {
      const v = env.vars.get(x.name);
      if (!v) throw new EvalError(`variable \`${x.name}\` is not bound`);
      return v;
    }
    case 'fun':
      if (x.name !== '' && x.args.length === 0 && env.params.has(x.name))
        return num(env.params.get(x.name)!);
      return fun(
        x.name,
        x.args.map((a) => evalTerm(a, env)),
      );
    case 'minus': {
      const v = evalTerm(x.x, env);
      if (v.t === 'num') return num(-v.v);
      if (v.t === 'fun' && v.name !== '') return { ...v, neg: !v.neg };
      throw new EvalError(`\`-\` applies only to integers and functions, not \`${showTerm(v)}\``);
    }
    case 'count':
      throw new EvalError('`count(…)` must be evaluated by the property checker');
    case 'arith': {
      const l = evalTerm(x.l, env);
      const r = evalTerm(x.r, env);
      if (l.t !== 'num' || r.t !== 'num')
        throw new EvalError(
          `\`${x.op}\` needs integers, found \`${showTerm(l)}\` and \`${showTerm(r)}\``,
        );
      return num(x.op === '+' ? l.v + r.v : x.op === '-' ? l.v - r.v : l.v * r.v);
    }
  }
}

/** Compares two ground terms in clingo's term order. */
export function compare(op: CmpOp, l: Term, r: Term): boolean {
  const c = compareTerms(l, r);
  switch (op) {
    case '=':
      return c === 0;
    case '!=':
      return c !== 0;
    case '<':
      return c < 0;
    case '<=':
      return c <= 0;
    case '>':
      return c > 0;
    case '>=':
      return c >= 0;
  }
}

/** Guards domain expansion against accidental blow-up. */
export const MAX_DOMAIN = 100_000;

/** The values of a domain. `sorts` are the declared sorts of the gadget's problem. */
export function domainValues(d: Domain, env: TermEnv, sorts: ReadonlyMap<string, Term[]>): Term[] {
  switch (d.kind) {
    case 'set': {
      const out: Term[] = [];
      for (const x of d.items) {
        const v = evalTerm(x, env);
        if (!out.some((y) => compareTerms(y, v) === 0)) out.push(v);
      }
      return out;
    }
    case 'range': {
      const lo = evalTerm(d.lo, env);
      const hi = evalTerm(d.hi, env);
      if (lo.t !== 'num' || hi.t !== 'num') throw new EvalError('interval bounds must be integers');
      if (hi.v - lo.v + 1 > MAX_DOMAIN) throw new EvalError(`interval larger than ${MAX_DOMAIN}`);
      const out: Term[] = [];
      for (let k = lo.v; k <= hi.v; k++) out.push(num(k));
      return out;
    }
    case 'sort': {
      const s = sorts.get(d.name);
      if (!s) throw new EvalError(`unknown sort \`${d.name}\``);
      return s;
    }
  }
}

/** All variables of a formula term. */
export function termVars(x: FTerm, out: VarRef[] = []): VarRef[] {
  switch (x.t) {
    case 'var':
      out.push({ name: x.name, start: x.start, end: x.end });
      break;
    case 'fun':
      x.args.forEach((a) => termVars(a, out));
      break;
    case 'arith':
      termVars(x.l, out);
      termVars(x.r, out);
      break;
    case 'minus':
      termVars(x.x, out);
      break;
    case 'count':
      for (const l of x.literals)
        for (const v of l.vars)
          if (v.name !== '_' && !v.inBraces) out.push({ name: v.name, start: v.start, end: v.end });
      break;
    default:
      break;
  }
  return out;
}

/** A domain's variables (a set or range may mention outer variables). */
export function domainVars(d: Domain): VarRef[] {
  if (d.kind === 'set') return d.items.flatMap((x) => termVars(x));
  if (d.kind === 'range') return [...termVars(d.lo), ...termVars(d.hi)];
  return [];
}

/** The ground text of a literal under a binding, as clingo body text. */
export function substituteLiteral(lit: Literal, env: TermEnv): string {
  let text = lit.text;
  const vars = [...lit.vars].sort((x, y) => y.at - x.at);
  for (const v of vars) {
    const value = env.vars.get(v.name);
    if (!value) continue;
    const shown = showTerm(value);
    const safe = value.t === 'num' && value.v < 0 ? `(${shown})` : shown;
    text = text.slice(0, v.at) + safe + text.slice(v.at + v.len);
  }
  return text.replace(/\s+/g, ' ').trim();
}
