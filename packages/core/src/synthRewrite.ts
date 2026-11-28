// Program rewriting for gadget synthesis (M17). The search keeps one clingo
// program that guesses candidate facts; what earlier candidates taught it is
// added as renamed copies of the gadget's program (the fragment encoding, the
// observe rules and `assuming`), which read the candidate facts:
//
// - a *query copy* guesses a witness of its own and, when its guard holds,
//   must satisfy the query's literals: "some solution has these properties";
// - a *kill copy* fixes one witness M found on an earlier candidate and holds
//   `kill` when M is not a solution of the candidate's program: a constraint
//   it violates, an atom no choice rule supports, or a bound it breaks.
//
// Copies rename every predicate the program defines (and the witness and
// interface predicates) with a prefix, and leave instance predicates, sort
// predicates and `port/1` shared. Kill copies need the program in a
// guess-and-check form: witness atoms only from choice rules, no
// disjunction, no directives but `#defined`. `killable` decides this
// conservatively; otherwise the search learns weaker, candidate-by-candidate
// constraints.
import { splitTopLevel } from './source';
import { splitStatements, type Statement } from './statements';

const AGGREGATES = /#(count|sum\+?|min|max)\s*$/;

/** Blanks comments and strings, keeping offsets (for scanning generated text). */
export function maskText(text: string): string {
  let out = '';
  let k = 0;
  while (k < text.length) {
    const c = text[k]!;
    if (c === '%') {
      const block = text[k + 1] === '*';
      const end = block ? text.indexOf('*%', k + 2) : text.indexOf('\n', k);
      const stop = end < 0 ? text.length : block ? end + 2 : end;
      out += text.slice(k, stop).replace(/[^\n]/g, ' ');
      k = stop;
    } else if (c === '"') {
      let j = k + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out +=
        '"' +
        ' '.repeat(Math.max(0, Math.min(j, text.length) - k - 1)) +
        (j < text.length ? '"' : '');
      k = j + 1;
    } else {
      out += c;
      k++;
    }
  }
  return out;
}

/**
 * Renames the predicates of `names` in clingo text: identifiers in atom
 * position (not inside the parentheses of a term, not in the term tuple of an
 * aggregate element, not after `#` or `@`) get `prefix` in front.
 */
export function renameAtoms(text: string, names: ReadonlySet<string>, prefix: string): string {
  const masked = maskText(text);
  type Ctx = 'paren' | 'agg-tuple' | 'agg-cond' | 'choice-atom' | 'choice-cond';
  const stack: Ctx[] = [];
  const edits: number[] = [];
  let k = 0;
  while (k < masked.length) {
    const c = masked[k]!;
    if (c === '(') {
      stack.push('paren');
      k++;
    } else if (c === ')') {
      if (stack[stack.length - 1] === 'paren') stack.pop();
      k++;
    } else if (c === '{') {
      stack.push(AGGREGATES.test(masked.slice(0, k)) ? 'agg-tuple' : 'choice-atom');
      k++;
    } else if (c === '}') {
      const top = stack[stack.length - 1];
      if (top && top !== 'paren') stack.pop();
      k++;
    } else if (c === ':' && masked[k + 1] !== '-') {
      const top = stack[stack.length - 1];
      if (top === 'agg-tuple') stack[stack.length - 1] = 'agg-cond';
      else if (top === 'choice-atom') stack[stack.length - 1] = 'choice-cond';
      k++;
    } else if (c === ';') {
      const top = stack[stack.length - 1];
      if (top === 'agg-cond') stack[stack.length - 1] = 'agg-tuple';
      else if (top === 'choice-cond') stack[stack.length - 1] = 'choice-atom';
      k++;
    } else if (/[a-z_]/.test(c) && (k === 0 || !/[A-Za-z0-9_'#@]/.test(masked[k - 1]!))) {
      let j = k + 1;
      while (j < masked.length && /[A-Za-z0-9_']/.test(masked[j]!)) j++;
      const id = masked.slice(k, j);
      const top = stack[stack.length - 1];
      if (names.has(id) && top !== 'paren' && top !== 'agg-tuple') edits.push(k);
      k = j;
    } else if (/[A-Z0-9]/.test(c)) {
      let j = k + 1;
      while (j < masked.length && /[A-Za-z0-9_']/.test(masked[j]!)) j++;
      k = j;
    } else k++;
  }
  let out = text;
  for (const at of edits.reverse()) out = out.slice(0, at) + prefix + out.slice(at);
  return out;
}

/** A choice rule, read: `L { a1 : c1 ; … } U :- body.` */
export interface ChoiceRule {
  lower?: string;
  upper?: string;
  elements: { atom: string; conds: string }[];
  body: string;
}

/** The parts of a statement: head and body at the top-level `:-`. */
function headBody(text: string): { head: string; body: string } {
  const masked = maskText(text);
  let depth = 0;
  for (let k = 0; k < masked.length - 1; k++) {
    const c = masked[k];
    if (c === '(' || c === '{') depth++;
    else if (c === ')' || c === '}') depth--;
    else if (c === ':' && masked[k + 1] === '-' && depth === 0)
      return { head: text.slice(0, k).trim(), body: text.slice(k + 2).trim() };
  }
  return { head: text.trim(), body: '' };
}

/** Reads a choice rule, or undefined if its head is not of the form `L { … } U`. */
export function parseChoice(text: string): ChoiceRule | undefined {
  const { head, body } = headBody(text);
  const masked = maskText(head);
  const open = masked.indexOf('{');
  if (open < 0) return undefined;
  let depth = 0;
  let close = -1;
  for (let k = open; k < masked.length; k++) {
    if (masked[k] === '{' || masked[k] === '(') depth++;
    else if (masked[k] === '}' || masked[k] === ')') {
      depth--;
      if (depth === 0 && masked[k] === '}') {
        close = k;
        break;
      }
    }
  }
  if (close < 0) return undefined;
  const lower = head.slice(0, open).trim();
  const upper = head.slice(close + 1).trim();
  if (/[{}]/.test(lower + upper) || /#/.test(lower + upper)) return undefined;
  const inner = head.slice(open + 1, close);
  const innerMasked = masked.slice(open + 1, close);
  const elements: ChoiceRule['elements'] = [];
  for (const [a, b] of splitTopLevel(innerMasked, ';')) {
    const el = inner.slice(a, b);
    const elMasked = innerMasked.slice(a, b);
    if (el.trim() === '') continue;
    let colon = -1;
    let d = 0;
    for (let k = 0; k < elMasked.length; k++) {
      const c = elMasked[k];
      if (c === '(') d++;
      else if (c === ')') d--;
      else if (c === ':' && d === 0 && elMasked[k + 1] !== '-') {
        colon = k;
        break;
      }
    }
    elements.push(
      colon < 0
        ? { atom: el.trim(), conds: '' }
        : { atom: el.slice(0, colon).trim(), conds: el.slice(colon + 1).trim() },
    );
  }
  if (elements.length === 0) return undefined;
  return {
    ...(lower ? { lower: lower.replace(/\s*(<=|<|=)\s*$/, '') } : {}),
    ...(upper ? { upper: upper.replace(/^\s*(<=|<|=)\s*/, '') } : {}),
    elements,
    body,
  };
}

/** The statements of a clingo text. */
export function statementsOfText(text: string): Statement[] {
  return splitStatements(text, maskText(text));
}

/** The predicate names a program defines (heads of facts, rules and choice rules). */
export function definedNames(statements: Statement[]): Set<string> {
  return new Set(statements.flatMap((s) => s.head.map((h) => h.name)));
}

const join = (...parts: string[]) => parts.filter((p) => p.trim() !== '').join(', ');
const rule = (head: string, body: string) => (body.trim() ? `${head} :- ${body}.` : `${head}.`);

/**
 * True if a program is in the guess-and-check form that kill copies need:
 * no disjunction, no directive but `#defined`, every choice rule readable
 * with heads over witness predicates only, and no witness predicate defined
 * by a rule that is not a choice rule.
 */
export function killable(statements: Statement[], witness: ReadonlySet<string>): boolean {
  for (const st of statements) {
    if (st.kind === 'weak') return false;
    if (st.kind === 'directive') {
      if (st.directive !== 'defined') return false;
      continue;
    }
    if (st.disjunction) return false;
    if (st.choice) {
      const c = parseChoice(st.text);
      if (!c) return false;
      if (!st.head.every((h) => witness.has(h.name))) return false;
    } else if (st.head.some((h) => witness.has(h.name))) return false;
  }
  return true;
}

/**
 * A query copy: the program renamed with `prefix`; its constraints and the
 * bounds of its choice rules hold only under `guard`, so the copy never makes
 * the guess program inconsistent when its guard is false.
 */
export function queryCopy(
  statements: Statement[],
  names: ReadonlySet<string>,
  prefix: string,
  guard: string,
): string[] {
  const r = (s: string) => renameAtoms(s, names, prefix);
  const out: string[] = [];
  for (const st of statements) {
    if (st.kind === 'directive') continue;
    if (st.kind === 'constraint') {
      const { body } = headBody(st.text);
      out.push(`:- ${join(guard, r(body))}.`);
      continue;
    }
    if (st.choice) {
      const c = parseChoice(st.text);
      if (!c) {
        out.push(`${r(st.text)}.`);
        continue;
      }
      const elems = c.elements.map((e) => (e.conds ? `${r(e.atom)} : ${r(e.conds)}` : r(e.atom)));
      out.push(rule(`{ ${elems.join('; ')} }`, r(c.body)));
      const count = `#count { ${c.elements.map((e) => `${e.atom} : ${join(r(e.atom), r(e.conds))}`).join('; ')} }`;
      if (c.lower) out.push(`:- ${join(guard, r(c.body), `${count} < ${c.lower}`)}.`);
      if (c.upper) out.push(`:- ${join(guard, r(c.body), `${count} > ${c.upper}`)}.`);
      continue;
    }
    out.push(`${r(st.text)}.`);
  }
  return out;
}

/**
 * A kill copy: `kill` holds iff the fixed witness (ground witness atoms) is
 * not a solution of the candidate's program. Requires `killable`.
 */
export function killCopy(
  statements: Statement[],
  names: ReadonlySet<string>,
  prefix: string,
  kill: string,
  witness: string[],
): string[] {
  const r = (s: string) => renameAtoms(s, names, prefix);
  const sup = `${prefix}gl_sup`;
  const has = `${prefix}gl_has`;
  const out: string[] = [];
  for (const a of witness) {
    out.push(`${r(a)}.`);
    out.push(`${has}(${a}).`);
  }
  out.push(`#defined ${sup}/1. #defined ${has}/1.`);
  for (const st of statements) {
    if (st.kind === 'directive') continue;
    if (st.kind === 'constraint') {
      out.push(rule(kill, r(headBody(st.text).body)));
      continue;
    }
    if (st.choice) {
      const c = parseChoice(st.text)!;
      for (const e of c.elements) out.push(rule(`${sup}(${e.atom})`, join(r(e.conds), r(c.body))));
      const count = `#count { ${c.elements.map((e) => `${e.atom} : ${join(r(e.atom), r(e.conds))}`).join('; ')} }`;
      if (c.lower) out.push(rule(kill, join(r(c.body), `${count} < ${c.lower}`)));
      if (c.upper) out.push(rule(kill, join(r(c.body), `${count} > ${c.upper}`)));
      continue;
    }
    out.push(`${r(st.text)}.`);
  }
  out.push(rule(kill, `${has}(A), not ${sup}(A)`));
  return out;
}
