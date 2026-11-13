// The statement splitter (spec §3, parser 3). It splits a clingo body into
// statements, recognises ground facts (expanding `;` pools and `..`
// intervals) and integrity constraints, and finds the predicates a rule
// defines. Everything else about a statement is left to clingo.
import { splitTopLevel } from './source';
import { parseTermPool, TermError, type Term } from './term';

export type StatementKind = 'fact' | 'rule' | 'constraint' | 'weak' | 'directive';

/** An atom in a rule head: the predicate it defines. */
export interface HeadAtom {
  name: string;
  arity: number;
  /** Offset into the body text. */
  start: number;
  /** The text of the atom's first argument, when it has one (for `place(G, I)`). */
  firstArg?: string;
}

export interface Statement {
  kind: StatementKind;
  /** The statement's text, without the final full stop. */
  text: string;
  /** Offsets into the body text; `end` is just after the full stop (or the text). */
  start: number;
  end: number;
  /** False if the body ended before a full stop. */
  terminated: boolean;
  /** For kind 'fact': the ground atoms, with pools and intervals expanded. */
  atoms?: Term[];
  /** For facts and rules: the predicates defined. */
  head: HeadAtom[];
  /** A choice rule (`{ … }` in the head). */
  choice: boolean;
  /** A disjunctive head (`;` or `|` at the top level of the head). */
  disjunction: boolean;
  /** For directives: the name after `#`, such as `show` or `script`. */
  directive?: string;
}

/**
 * Splits a body into statements. `text` is the original body and `masked`
 * the same body with comments, strings and scripts blanked (see source.ts).
 */
export function splitStatements(text: string, masked: string): Statement[] {
  const out: Statement[] = [];
  let start = 0;
  const n = masked.length;
  const push = (from: number, to: number, terminated: boolean) => {
    let s = from;
    while (s < to && /\s/.test(masked[s]!)) s++;
    if (s >= to) return;
    out.push(classify(text, masked, s, to, terminated));
  };
  for (let k = 0; k < n; k++) {
    if (masked[k] !== '.') continue;
    if (masked[k + 1] === '.' || masked[k - 1] === '.') continue; // part of `..`
    // a weak constraint `:~ body. [w@p, t]` carries its weight after the full stop
    if (/^\s*:~/.test(masked.slice(start, k))) {
      let j = k + 1;
      while (j < n && /\s/.test(masked[j]!)) j++;
      if (masked[j] === '[') {
        const close = masked.indexOf(']', j);
        const stop = close < 0 ? n : close + 1;
        push(start, stop, true);
        start = stop;
        k = stop - 1;
        continue;
      }
    }
    push(start, k, true);
    start = k + 1;
  }
  push(start, n, false);
  return out;
}

function classify(
  text: string,
  masked: string,
  s: number,
  e: number,
  terminated: boolean,
): Statement {
  let trimEnd = e;
  while (trimEnd > s && /\s/.test(masked[trimEnd - 1]!)) trimEnd--;
  const base = {
    text: text.slice(s, trimEnd),
    start: s,
    end: terminated ? e + 1 : e,
    terminated,
    head: [] as HeadAtom[],
    choice: false,
    disjunction: false,
  };
  const m = masked.slice(s, trimEnd);
  if (m.startsWith('#')) {
    const name = /^#([A-Za-z_]+)/.exec(m)?.[1] ?? '';
    return { ...base, kind: 'directive', directive: name };
  }
  const ops = topLevelOps(m);
  if (ops.weak >= 0) return { ...base, kind: 'weak' };
  const headEnd = ops.ifs >= 0 ? s + ops.ifs : trimEnd;
  const head = analyseHead(text, masked, s, headEnd);
  if (ops.ifs >= 0) {
    if (masked.slice(s, headEnd).trim() === '') return { ...base, kind: 'constraint' };
    return { ...base, kind: 'rule', ...head };
  }
  if (!head.choice && !head.disjunction && terminated) {
    try {
      const atoms = parseTermPool(text.slice(s, trimEnd));
      if (atoms.every((a) => a.t === 'fun' && a.name !== ''))
        return { ...base, kind: 'fact', atoms, ...head };
    } catch (err) {
      if (!(err instanceof TermError)) throw err;
    }
  }
  return { ...base, kind: 'rule', ...head };
}

/** Offsets of the first top-level `:-` and `:~` in a masked statement. */
function topLevelOps(m: string): { ifs: number; weak: number } {
  let depth = 0;
  let ifs = -1;
  let weak = -1;
  for (let k = 0; k < m.length; k++) {
    const c = m[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ':' && depth === 0) {
      if (m[k + 1] === '-' && ifs < 0) ifs = k;
      if (m[k + 1] === '~' && weak < 0) weak = k;
    }
  }
  return { ifs, weak };
}

/** Finds the atoms a head defines, and whether it is a choice or a disjunction. */
function analyseHead(
  text: string,
  masked: string,
  s: number,
  e: number,
): { head: HeadAtom[]; choice: boolean; disjunction: boolean } {
  const head: HeadAtom[] = [];
  // a choice head: the elements are inside the first top-level brace pair
  let depth = 0;
  for (let k = s; k < e; k++) {
    const c = masked[k];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === '{' && depth === 0) {
      // an aggregate head such as `#count { … }` is not a choice over atoms
      if (/#[a-z]+\s*$/.test(masked.slice(s, k)))
        return { head, choice: false, disjunction: false };
      let close = k;
      let d = 0;
      for (; close < e; close++) {
        if (masked[close] === '{') d++;
        else if (masked[close] === '}' && --d === 0) break;
      }
      for (const [a, b] of splitTopLevel(masked, ';', k + 1, close)) {
        const [condStart, condEnd] = splitTopLevel(masked, ':', a, b)[0]!;
        const atom = readAtom(text, masked, condStart, condEnd);
        if (atom) head.push(atom);
      }
      return { head, choice: true, disjunction: false };
    }
  }
  const elements = splitTopLevel(masked, ';|', s, e);
  for (const [a, b] of elements) {
    const [x, y] = splitTopLevel(masked, ':', a, b)[0]!;
    const atom = readAtom(text, masked, x, y);
    if (atom) head.push(atom);
  }
  return { head, choice: false, disjunction: elements.length > 1 };
}

const ATOM_START = /^\s*-?\s*(_*[a-z][A-Za-z0-9_']*)/;

/** Reads `[-]name[(args)]` at the start of a head element. */
function readAtom(text: string, masked: string, s: number, e: number): HeadAtom | undefined {
  const m = ATOM_START.exec(masked.slice(s, e));
  if (!m) return undefined;
  const name = m[1]!;
  const nameEnd = s + m[0].length;
  const start = nameEnd - name.length;
  let k = nameEnd;
  while (k < e && /\s/.test(masked[k]!)) k++;
  if (masked[k] !== '(') {
    // `a = b` and similar comparisons are not atoms
    if (/^\s*(=|!=|<|>|\+|\*|\/|\.\.)/.test(masked.slice(k, e))) return undefined;
    return { name, arity: 0, start };
  }
  let close = k;
  let d = 0;
  for (; close < e; close++) {
    if (masked[close] === '(') d++;
    else if (masked[close] === ')' && --d === 0) break;
  }
  if (masked.slice(k + 1, close).trim() === '') return { name, arity: 0, start };
  // with pools, the arity is that of the first alternative
  const [alt0] = splitTopLevel(masked, ';', k + 1, close);
  const args = splitTopLevel(masked, ',', alt0![0], alt0![1]);
  const firstArg = text.slice(args[0]![0], args[0]![1]).trim();
  return { name, arity: args.length, start, firstArg };
}

const BODY_PREDICATE = /(?<![A-Za-z0-9_'@#])_*[a-z][A-Za-z0-9_']*/g;

/**
 * True if a program is certainly deterministic: given its input facts it has
 * at most one answer set, and exactly one once its integrity constraints are
 * removed (spec §7, the shortcut). The test is conservative. It accepts
 * facts, integrity constraints and normal rules without recursion through
 * negation, aggregates or conditional literals; it rejects choice rules,
 * disjunction, heads it cannot read, weak constraints and every directive
 * but `#const` and `#defined`.
 */
export function isDeterministic(statements: Statement[], masked: string): boolean {
  const edges: { head: string; body: string; negative: boolean }[] = [];
  for (const st of statements) {
    if (st.kind === 'directive') {
      if (st.directive !== 'const' && st.directive !== 'defined') return false;
      continue;
    }
    if (st.kind === 'weak' || st.choice || st.disjunction) return false;
    if (st.kind !== 'rule') continue;
    const m = masked.slice(st.start, st.start + st.text.length);
    const { ifs } = topLevelOps(m);
    const head = ifs < 0 ? m : m.slice(0, ifs);
    // an aggregate or a conditional literal in the head, or a head that was not read
    if (st.head.length === 0 || /[#:{]/.test(head)) return false;
    const body = ifs < 0 ? '' : m.slice(ifs + 2);
    const negative = /\bnot\b|[#{:]/.test(body);
    for (const p of body.match(BODY_PREDICATE) ?? []) {
      if (p === 'not') continue;
      for (const h of st.head) edges.push({ head: h.name, body: p, negative });
    }
  }
  const next = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!next.has(e.head)) next.set(e.head, new Set());
    next.get(e.head)!.add(e.body);
  }
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const todo = [from];
    while (todo.length) {
      const x = todo.pop()!;
      if (x === to) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      todo.push(...(next.get(x) ?? []));
    }
    return false;
  };
  return !edges.some((e) => e.negative && reaches(e.body, e.head));
}
