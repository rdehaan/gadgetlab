// The ground-term parser (spec §3, parser 2): reads answer sets and simple
// facts. It accepts clingo's ground term syntax, plus `;` pools and integer
// `..` intervals, which it expands.

export type Term =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  /** Constants are functions without arguments; tuples have the name ''. */
  | { t: 'fun'; name: string; args: Term[]; neg: boolean }
  | { t: 'inf' }
  | { t: 'sup' };

export class TermError extends Error {
  constructor(
    message: string,
    /** Offset into the parsed text. */
    readonly offset: number,
  ) {
    super(message);
  }
}

export const num = (v: number): Term => ({ t: 'num', v });
export const fun = (name: string, args: Term[] = [], neg = false): Term => ({
  t: 'fun',
  name,
  args,
  neg,
});

type Tok =
  | { k: 'num'; v: number; at: number }
  | { k: 'id'; v: string; at: number }
  | { k: 'var'; v: string; at: number }
  | { k: 'str'; v: string; at: number }
  | { k: 'p'; v: string; at: number }
  | { k: 'end'; at: number };

const ID = /_*[a-z][A-Za-z0-9_']*/y;
const VAR = /_*[A-Z][A-Za-z0-9_']*|_/y;
const NUM = /[0-9]+/y;

function tokenize(text: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '%') {
      if (text[i + 1] === '*') {
        const e = text.indexOf('*%', i + 2);
        i = e < 0 ? n : e + 2;
      } else {
        const e = text.indexOf('\n', i);
        i = e < 0 ? n : e;
      }
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let v = '';
      while (j < n && text[j] !== '"') {
        if (text[j] === '\\') {
          const e = text[j + 1];
          v += e === 'n' ? '\n' : e === 't' ? '\t' : (e ?? '');
          j += 2;
        } else v += text[j++];
      }
      if (j >= n) throw new TermError('unterminated string', i);
      toks.push({ k: 'str', v, at: i });
      i = j + 1;
      continue;
    }
    let matched = false;
    for (const [re, k] of [
      [NUM, 'num'],
      [ID, 'id'],
      [VAR, 'var'],
    ] as const) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m) {
        toks.push(k === 'num' ? { k, v: Number(m[0]), at: i } : { k, v: m[0], at: i });
        i += m[0].length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (text.startsWith('..', i)) {
      toks.push({ k: 'p', v: '..', at: i });
      i += 2;
      continue;
    }
    if (text.startsWith('#inf', i) || text.startsWith('#sup', i)) {
      toks.push({ k: 'p', v: text.slice(i, i + 4), at: i });
      i += 4;
      continue;
    }
    if ('(),;-'.includes(c)) {
      toks.push({ k: 'p', v: c, at: i });
      i++;
      continue;
    }
    throw new TermError(`unexpected \`${c}\` in a ground term`, i);
  }
  toks.push({ k: 'end', at: n });
  return toks;
}

/** Guards pool and interval expansion against accidental blow-up. */
const MAX_EXPANSION = 100_000;

class Parser {
  private p = 0;
  constructor(
    private readonly toks: Tok[],
    private readonly allowPools: boolean,
  ) {}

  private peek(): Tok {
    return this.toks[this.p]!;
  }
  private isP(v: string): boolean {
    const t = this.peek();
    return t.k === 'p' && t.v === v;
  }
  private expectP(v: string): void {
    if (!this.isP(v)) throw new TermError(`expected \`${v}\``, this.peek().at);
    this.p++;
  }

  atEnd(): boolean {
    return this.peek().k === 'end';
  }
  failHere(msg: string): never {
    throw new TermError(msg, this.peek().at);
  }

  /** term := simple ('..' simple)? */
  term(): Term[] {
    const lo = this.simple();
    if (!this.isP('..')) return lo;
    const at = this.peek().at;
    if (!this.allowPools) throw new TermError('intervals are not allowed here', at);
    this.p++;
    const hi = this.simple();
    if (lo.length !== 1 || hi.length !== 1 || lo[0]!.t !== 'num' || hi[0]!.t !== 'num') {
      throw new TermError('interval bounds must be integers', at);
    }
    const a = (lo[0] as { v: number }).v;
    const b = (hi[0] as { v: number }).v;
    if (b - a + 1 > MAX_EXPANSION) throw new TermError('interval too large', at);
    const out: Term[] = [];
    for (let k = a; k <= b; k++) out.push(num(k));
    return out;
  }

  private simple(): Term[] {
    const t = this.peek();
    if (t.k === 'p' && t.v === '-') {
      this.p++;
      return this.simple().map((x) => {
        if (x.t === 'num') return num(-x.v);
        if (x.t === 'fun' && x.name !== '') return { ...x, neg: !x.neg };
        throw new TermError('`-` applies only to integers and functions', t.at);
      });
    }
    this.p++;
    switch (t.k) {
      case 'num':
        return [num(t.v)];
      case 'str':
        return [{ t: 'str', v: t.v }];
      case 'var':
        throw new TermError(`variable \`${t.v}\` in a ground term`, t.at);
      case 'end':
        throw new TermError('expected a term', t.at);
      case 'id':
        if (this.isP('(')) {
          this.p++;
          const alts = this.argPool();
          this.expectP(')');
          return alts.map(({ args }) => fun(t.v, args));
        }
        return [fun(t.v)];
      case 'p':
        if (t.v === '#inf') return [{ t: 'inf' }];
        if (t.v === '#sup') return [{ t: 'sup' }];
        if (t.v === '(') {
          const alts = this.argPool();
          this.expectP(')');
          return alts.flatMap(({ args, trailing }) =>
            args.length === 1 && !trailing ? args : [fun('', args)],
          );
        }
        throw new TermError(`unexpected \`${t.v}\``, t.at);
    }
  }

  /** args (';' args)*, each alternative expanded to its cartesian product. */
  private argPool(): { args: Term[]; trailing: boolean }[] {
    const out: { args: Term[]; trailing: boolean }[] = [];
    for (;;) {
      const cols: Term[][] = [];
      let trailing = false;
      if (!this.isP(')') && !this.isP(';')) {
        cols.push(this.term());
        while (this.isP(',')) {
          this.p++;
          if (this.isP(')') || this.isP(';')) {
            trailing = true;
            break;
          }
          cols.push(this.term());
        }
      }
      let combos: Term[][] = [[]];
      for (const col of cols) {
        const next: Term[][] = [];
        for (const prefix of combos) for (const x of col) next.push([...prefix, x]);
        if (next.length > MAX_EXPANSION) this.failHere('pool too large');
        combos = next;
      }
      for (const args of combos) out.push({ args, trailing });
      if (!this.isP(';')) return out;
      if (!this.allowPools) this.failHere('pools are not allowed here');
      this.p++;
    }
  }
}

/** Parses a ground term, expanding pools and intervals into all alternatives. */
export function parseTermPool(text: string): Term[] {
  const parser = new Parser(tokenize(text), true);
  const alts = parser.term();
  if (!parser.atEnd()) parser.failHere('unexpected text after the term');
  return alts;
}

/** Parses a single ground term, without pools or intervals. */
export function parseTerm(text: string): Term {
  const parser = new Parser(tokenize(text), false);
  const alts = parser.term();
  if (!parser.atEnd()) parser.failHere('unexpected text after the term');
  if (alts.length !== 1) throw new TermError('expected a single term', 0);
  return alts[0]!;
}

function showString(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
}

/** Prints a term the way clingo does. */
export function showTerm(x: Term): string {
  switch (x.t) {
    case 'num':
      return String(x.v);
    case 'str':
      return showString(x.v);
    case 'inf':
      return '#inf';
    case 'sup':
      return '#sup';
    case 'fun': {
      const sign = x.neg ? '-' : '';
      if (x.name === '')
        return `(${x.args.map(showTerm).join(',')}${x.args.length === 1 ? ',' : ''})`;
      return x.args.length === 0
        ? sign + x.name
        : `${sign}${x.name}(${x.args.map(showTerm).join(',')})`;
    }
  }
}

/**
 * Rank of a term in clingo's symbol order: #inf < integers < constants <
 * negated constants < strings < functions < negated functions < #sup.
 */
function rank(x: Term): number {
  switch (x.t) {
    case 'inf':
      return 0;
    case 'num':
      return 1;
    case 'str':
      return 4;
    case 'sup':
      return 7;
    case 'fun':
      return x.args.length === 0 ? (x.neg ? 3 : 2) : x.neg ? 6 : 5;
  }
}

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * clingo's total order on ground terms. Functions compare by arity, then
 * name, then arguments from left to right. Checked against clingo by a test.
 */
export function compareTerms(a: Term, b: Term): number {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (a.t === 'num' && b.t === 'num') return a.v - b.v;
  if (a.t === 'str' && b.t === 'str') return cmpStr(a.v, b.v);
  if (a.t === 'fun' && b.t === 'fun') {
    if (a.args.length !== b.args.length) return a.args.length - b.args.length;
    const c = cmpStr(a.name, b.name);
    if (c) return c;
    for (let k = 0; k < a.args.length; k++) {
      const d = compareTerms(a.args[k]!, b.args[k]!);
      if (d) return d;
    }
  }
  return 0;
}

/** Compares two lists of terms lexicographically, shorter lists first on a tie. */
export function compareTermLists(a: Term[], b: Term[]): number {
  for (let k = 0; k < Math.min(a.length, b.length); k++) {
    const d = compareTerms(a[k]!, b[k]!);
    if (d) return d;
  }
  return a.length - b.length;
}

/** The predicate name and arity of an atom, or undefined if it is not an atom. */
export function signatureOf(x: Term): { name: string; arity: number } | undefined {
  return x.t === 'fun' && x.name !== '' ? { name: x.name, arity: x.args.length } : undefined;
}

/** True if the term contains a string anywhere. */
export function containsString(x: Term): boolean {
  return x.t === 'str' || (x.t === 'fun' && x.args.some(containsString));
}
