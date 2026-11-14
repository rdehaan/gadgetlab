// Canvas edits as text edits (spec §8, "Text and canvas synchronisation").
// The text is the source of truth: every canvas or fact-table action becomes
// a minimal edit of the `facts`, `ports` or `layout` sub-block of one block,
// and nothing else in the file is touched.
//
//   rule 2  adding inserts one fact statement; deleting removes one
//   rule 3  a pooled or interval statement is expanded into single facts
//           before one of its facts is deleted or changed
//   rule 4  `materialise` replaces rules by their ground facts
//   rule 5  comments and statement order are preserved
//   rule 6  positions live in `layout`; renaming updates the layout entry
//
// Operations are applied one at a time to a draft of the text, which is
// parsed again after each step, so no operation works with stale offsets.
import { isFactBlock, paramValues, substituteParams, type FactBlock } from './ground';
import { statementsOf } from './lint';
import type { Block, Problem, SubBlock } from './model';
import { parseProject } from './project';
import { SourceFile, splitTopLevel } from './source';
import type { Statement } from './statements';
import { parseTerm, parseTermPool, showTerm, TermError, type Term } from './term';

/** Replace `[from, to)` of the text by `insert`. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export type EditOp =
  /** Add ground facts, one statement each. Facts already written are skipped. */
  | { op: 'add'; facts: string[] }
  /** Remove ground facts. */
  | { op: 'remove'; facts: string[] }
  /** Change one ground fact into another, in place. */
  | { op: 'replace'; fact: string; by: string }
  /** Rename an element in facts, ports and layout. */
  | { op: 'rename'; from: string; to: string }
  /** Make an element a port, or stop it being one. */
  | { op: 'port'; element: string; on: boolean }
  /** Set positions in the `layout` sub-block. */
  | { op: 'move'; positions: { element: string; x: number; y: number }[] }
  /** Remove elements: every fact that mentions them, their ports and their positions. */
  | { op: 'removeElements'; elements: string[] }
  /** Replace every statement that is not a ground fact by the given ground facts. */
  | { op: 'materialise'; facts: string[] };

export class EditError extends Error {}

export interface EditResult {
  /** The new text. */
  text: string;
  /** The edit as one change of the old text; undefined if nothing changed. */
  change?: TextChange;
}

/** Applies changes (non-overlapping, any order) to a text. */
export function applyChanges(text: string, changes: TextChange[]): string {
  const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  let out = '';
  let at = 0;
  for (const c of sorted) {
    if (c.from < at) throw new Error('overlapping text changes');
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
}

/** The single change that turns `a` into `b`: what lies between their common prefix and suffix. */
export function diffText(a: string, b: string): TextChange | undefined {
  if (a === b) return undefined;
  let p = 0;
  const n = Math.min(a.length, b.length);
  while (p < n && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { from: p, to: a.length - s, insert: b.slice(p, b.length - s) };
}

/** A fresh element name: the prefix followed by the least positive number not taken. */
export function freshName(prefix: string, taken: ReadonlySet<string>): string {
  for (let k = 1; ; k++) if (!taken.has(`${prefix}${k}`)) return `${prefix}${k}`;
}

/** The name prefix of a vertex kind: the first letter of its predicate. */
export function kindPrefix(pred: string): string {
  return /[a-z]/.exec(pred)?.[0] ?? 'n';
}

function term(text: string, what: string): Term {
  try {
    return parseTerm(text);
  } catch (e) {
    if (!(e instanceof TermError)) throw e;
    throw new EditError(`\`${text}\` is not a ground ${what}: ${e.message}`);
  }
}

function atomTerm(text: string): Extract<Term, { t: 'fun' }> {
  const t = term(text, 'fact');
  if (t.t !== 'fun' || t.name === '') throw new EditError(`\`${text}\` is not a fact`);
  return t;
}

/** The text being edited, parsed again whenever it changes. */
class Draft {
  text: string;
  private cached?: { block: FactBlock; own?: Problem };

  constructor(
    text: string,
    private readonly fileName: string,
    private readonly blockName: string,
    private readonly givenProblem?: Problem,
    /** Edit the `parts`, `ports` and `layout` of a composite instead of a fact block. */
    private readonly composite = false,
  ) {
    this.text = text;
  }

  private load() {
    if (!this.cached) {
      const project = parseProject(this.text, this.fileName);
      const b = project.byName.get(this.blockName);
      const ok = this.composite
        ? b?.kind === 'gadget' && b.variant === 'composite'
        : isFactBlock(b);
      if (!b || !ok || (b.kind !== 'gadget' && b.kind !== 'instance'))
        throw new EditError(
          this.composite
            ? `\`${this.blockName}\` is not a composite`
            : `\`${this.blockName}\` is not a concrete gadget or an instance`,
        );
      const own = project.byName.get(b.problem.name);
      this.cached = { block: b, ...(own?.kind === 'problem' ? { own } : {}) };
    }
    return this.cached;
  }

  get block(): FactBlock {
    return this.load().block;
  }

  /** The block's problem: the caller's (which may come from an included file), else the draft's own. */
  get problem(): Problem {
    const p = this.givenProblem ?? this.load().own;
    if (!p) throw new EditError(`unknown problem \`${this.block.problem.name}\``);
    return p;
  }

  sub(name: string): SubBlock | undefined {
    return this.block.subs.find((s) => s.name === name);
  }

  apply(changes: TextChange[]) {
    if (!changes.length) return;
    this.text = applyChanges(this.text, changes);
    delete this.cached;
  }
}

// ---------------------------------------------------------------- text shapes

/** The offset in `body` of the newline that ends the line of `from`, skipping comments; -1 if none. */
function lineEndAfter(body: string, from: number): number {
  let p = from;
  while (p < body.length) {
    const c = body[p]!;
    if (c === '\n') return p;
    if (c === '%') {
      if (body[p + 1] === '*') {
        const e = body.indexOf('*%', p + 2);
        if (e < 0) return -1;
        p = e + 2;
      } else {
        const e = body.indexOf('\n', p);
        return e;
      }
    } else if (/\s/.test(c)) p++;
    else return -1;
  }
  return -1;
}

/** Inserts statements at the end of a sub-block, creating the sub-block if it is missing. */
function insertInto(d: Draft, name: string, stmts: string[]): TextChange[] {
  if (!stmts.length) return [];
  const s = d.sub(name);
  if (!s) return [createSub(d.text, d.block, name, stmts)];
  const body = s.body;
  const sts = statementsOf(s);
  if (sts.length) {
    const last = sts[sts.length - 1]!;
    const lineStart = body.lastIndexOf('\n', last.start);
    if (lineStart >= 0) {
      const indent = /^[ \t]*/.exec(body.slice(lineStart + 1))![0];
      const nl = lineEndAfter(body, last.end);
      const at = s.bodyStart + (nl >= 0 ? nl : last.end);
      return [{ from: at, to: at, insert: stmts.map((x) => `\n${indent}${x}`).join('') }];
    }
    const at = s.bodyStart + last.end;
    return [{ from: at, to: at, insert: stmts.map((x) => ` ${x}`).join('') }];
  }
  const lastNl = body.lastIndexOf('\n');
  if (lastNl >= 0) {
    const closeIndent = /^[ \t]*/.exec(body.slice(lastNl + 1))![0];
    const at = s.bodyStart + lastNl;
    return [{ from: at, to: at, insert: stmts.map((x) => `\n${closeIndent}  ${x}`).join('') }];
  }
  const end = body.trimEnd().length;
  const at = s.bodyStart + end;
  return [
    {
      from: at,
      to: at,
      insert: stmts.map((x) => ` ${x}`).join('') + (end === body.length ? ' ' : ''),
    },
  ];
}

function createSub(text: string, block: Block, name: string, stmts: string[]): TextChange {
  const close = block.span.end - 1;
  if (text[close] !== '}') throw new EditError(`cannot find the end of block \`${block.name}\``);
  const lineStart = text.lastIndexOf('\n', close - 1) + 1;
  const before = text.slice(lineStart, close);
  if (before.trim() === '') {
    const insert =
      `${before}  ${name} {\n` +
      stmts.map((x) => `${before}    ${x}\n`).join('') +
      `${before}  }\n`;
    return { from: lineStart, to: lineStart, insert };
  }
  const gap = /\s$/.test(before) ? '' : ' ';
  return { from: close, to: close, insert: `${gap}${name} { ${stmts.join(' ')} } ` };
}

/** Removes a statement, with the line it stood on if nothing else is on it. */
function removeStatement(s: SubBlock, st: Statement): TextChange {
  const body = s.body;
  const lineStart = body.lastIndexOf('\n', st.start) + 1;
  const nl = body.indexOf('\n', st.end);
  const lineEnd = nl < 0 ? body.length : nl;
  const before = body.slice(lineStart, st.start);
  const after = body.slice(st.end, lineEnd);
  let from = st.start;
  let to = st.end;
  const alone = before.trim() === '' && after.trim() === '';
  if (alone && nl >= 0 && lineStart > 0) {
    // alone on its line: the whole line goes
    from = lineStart;
    to = nl + 1;
  } else if (alone && nl < 0) {
    // the last thing before the closing brace
    to = lineEnd;
    if (lineStart === 0 && before.length > 1) from = lineStart + 1;
  } else if (after.trim() !== '') {
    to += /^[ \t]*/.exec(after)![0].length;
  } else if (before.trim() !== '') {
    from -= /[ \t]*$/.exec(before)![0].length;
  }
  return { from: s.bodyStart + from, to: s.bodyStart + to, insert: '' };
}

/** The comments written inside a statement, as raw text. */
function commentsIn(s: SubBlock, st: Statement): string[] {
  const out: string[] = [];
  const end = st.start + st.text.length;
  let k = st.start;
  while (k < end) {
    if (s.body[k] === '%' && s.masked[k] !== '%') {
      let e: number;
      if (s.body[k + 1] === '*') {
        const c = s.body.indexOf('*%', k + 2);
        e = c < 0 ? end : c + 2;
      } else {
        const c = s.body.indexOf('\n', k);
        e = c < 0 ? end : c;
      }
      out.push(s.body.slice(k, Math.min(e, end)));
      k = e;
    } else k++;
  }
  return out;
}

/** Replaces a statement by other statements, on one line, keeping its comments. */
function replaceStatement(s: SubBlock, st: Statement, stmts: string[]): TextChange {
  if (!stmts.length) return removeStatement(s, st);
  const nl = s.body.indexOf('\n', st.end);
  const restOfLine = s.body.slice(st.end, nl < 0 ? s.body.length : nl);
  const comments = commentsIn(s, st).map((c) => {
    if (c.startsWith('%*')) return c;
    // a line comment may only stay one if nothing follows the statement on its line
    if (restOfLine.trim() === '' && nl >= 0) return c;
    return c.includes('*%') ? '' : `%*${c.slice(1)} *%`;
  });
  const block = comments.filter((c) => c.startsWith('%*'));
  const line = comments.filter((c) => c !== '' && !c.startsWith('%*'));
  const insert = [...stmts, ...block, ...line].join(' ');
  return { from: s.bodyStart + st.start, to: s.bodyStart + st.end, insert };
}

// ------------------------------------------------------------------ statements

interface FactStatement {
  st: Statement;
  /** The atoms as written. */
  raw: Term[];
  /** The atoms with parameters replaced by their values: what grounding gives. */
  keys: string[];
}

function factStatements(
  d: Draft,
  name: string,
): { sub: SubBlock; list: FactStatement[] } | undefined {
  const sub = d.sub(name);
  if (!sub) return undefined;
  const params = name === 'facts' ? paramValues(d.block) : {};
  const list: FactStatement[] = [];
  for (const st of statementsOf(sub)) {
    let raw: Term[] | undefined = st.kind === 'fact' ? st.atoms : undefined;
    if (!raw && name === 'ports' && st.terminated) {
      // a port may be any ground term, such as an integer
      try {
        raw = parseTermPool(st.text);
      } catch (e) {
        if (!(e instanceof TermError)) throw e;
      }
    }
    if (raw) list.push({ st, raw, keys: raw.map((a) => showTerm(substituteParams(a, params))) });
  }
  return { sub, list };
}

const stmt = (t: Term) => `${showTerm(t)}.`;

/**
 * Rewrites the atoms of the fact statements of one sub-block, one statement
 * per step. `map` returns the new atom for an atom, undefined to drop it, or
 * the same object to keep it. A statement whose atoms all stay is not touched;
 * one that changes is replaced by single facts (rule 3), unless `inPlace`
 * finds a replacement of the statement's own text.
 */
function rewrite(
  d: Draft,
  name: string,
  map: (atom: Term, key: string) => Term | undefined,
  inPlace?: (sub: SubBlock, fs: FactStatement, next: Term[]) => string | undefined,
) {
  for (let guard = 0; guard < 100000; guard++) {
    const found = factStatements(d, name);
    if (!found) return;
    let changed = false;
    for (const fs of found.list) {
      const next: Term[] = [];
      let differs = false;
      fs.raw.forEach((a, k) => {
        const b = map(a, fs.keys[k]!);
        if (b !== a) differs = true;
        if (b) next.push(b);
      });
      if (!differs) continue;
      const seen = new Set<string>();
      const unique = next.filter((a) => {
        const k = showTerm(a);
        return seen.has(k) ? false : (seen.add(k), true);
      });
      const text = unique.length ? inPlace?.(found.sub, fs, unique) : undefined;
      d.apply([
        text !== undefined
          ? {
              from: found.sub.bodyStart + fs.st.start,
              to: found.sub.bodyStart + fs.st.start + fs.st.text.length,
              insert: text,
            }
          : replaceStatement(found.sub, fs.st, unique.map(stmt)),
      ]);
      changed = true;
      break;
    }
    if (!changed) return;
  }
  throw new Error('edit did not terminate');
}

/** The `elem` argument positions of a predicate; none when it is not declared. */
function elemPositions(problem: Problem, name: string, arity: number): number[] {
  const d = problem.instanceSig.find((x) => x.name === name && x.args.length === arity);
  return d ? d.args.flatMap((a, k) => (a === 'elem' ? [k] : [])) : [];
}

function mentions(problem: Problem, atom: Term, elements: ReadonlySet<string>): boolean {
  if (atom.t !== 'fun') return false;
  return elemPositions(problem, atom.name, atom.args.length).some((k) =>
    elements.has(showTerm(atom.args[k]!)),
  );
}

function renameIn(problem: Problem, atom: Term, from: string, to: Term): Term {
  if (atom.t !== 'fun') return atom;
  const at = elemPositions(problem, atom.name, atom.args.length).filter(
    (k) => showTerm(atom.args[k]!) === from,
  );
  if (!at.length) return atom;
  return { ...atom, args: atom.args.map((a, k) => (at.includes(k) ? to : a)) };
}

/**
 * Renames an element inside a statement's own text, keeping its spacing and
 * pools: every argument at an `elem` position that is exactly the old name is
 * replaced. Returns undefined when that does not give the expected atoms (the
 * name hides in an interval or a nested pool); the caller then expands.
 */
function renameInText(
  problem: Problem,
  sub: SubBlock,
  fs: FactStatement,
  from: string,
  to: string,
  expected: Term[],
): string | undefined {
  const s0 = fs.st.start;
  const e0 = s0 + fs.st.text.length;
  const m = sub.masked;
  const open = m.indexOf('(', s0);
  if (open < 0 || open >= e0 || m[e0 - 1] !== ')') return undefined;
  if (!/^\s*[a-z_][A-Za-z0-9_']*\s*$/.test(m.slice(s0, open))) return undefined;
  const name = m.slice(s0, open).trim();
  const edits: TextChange[] = [];
  for (const [a, b] of splitTopLevel(m, ';', open + 1, e0 - 1)) {
    const args = splitTopLevel(m, ',', a, b);
    const elems = elemPositions(problem, name, args.length);
    for (const k of elems) {
      const [x, y] = args[k]!;
      const seg = m.slice(x, y);
      const lead = seg.length - seg.trimStart().length;
      const trimmed = seg.trim();
      const at = x + lead;
      // a string or a comment inside the argument: leave it to the expansion
      if (sub.body.slice(at, at + trimmed.length) !== trimmed) return undefined;
      try {
        if (showTerm(parseTerm(trimmed)) === from)
          edits.push({ from: at - s0, to: at + trimmed.length - s0, insert: to });
      } catch (e) {
        if (!(e instanceof TermError)) throw e;
        return undefined;
      }
    }
  }
  const text = applyChanges(fs.st.text, edits);
  try {
    const got = parseTermPool(text).map(showTerm);
    const want = expected.map(showTerm);
    // `expected` has duplicates removed; compare as sets, in order of first occurrence
    const uniq = got.filter((x, k) => got.indexOf(x) === k);
    if (uniq.length !== want.length || uniq.some((x, k) => x !== want[k])) return undefined;
  } catch (e) {
    if (!(e instanceof TermError)) throw e;
    return undefined;
  }
  return text;
}

/** Every element of the block: terms at `elem` positions of its fact statements, and its ports. */
function elementsOf(d: Draft): Set<string> {
  const out = new Set<string>();
  for (const fs of factStatements(d, 'facts')?.list ?? []) {
    for (const key of fs.keys) {
      const a = parseTerm(key);
      if (a.t !== 'fun') continue;
      for (const k of elemPositions(d.problem, a.name, a.args.length))
        out.add(showTerm(a.args[k]!));
    }
  }
  if (d.block.kind === 'gadget') for (const p of d.block.ports) out.add(p.key);
  return out;
}

// ------------------------------------------------------------------ operations

function run(d: Draft, op: EditOp) {
  switch (op.op) {
    case 'add': {
      const have = new Set(factStatements(d, 'facts')?.list.flatMap((f) => f.keys) ?? []);
      const fresh: string[] = [];
      for (const f of op.facts) {
        const key = showTerm(atomTerm(f));
        if (have.has(key)) continue;
        have.add(key);
        fresh.push(`${key}.`);
      }
      d.apply(insertInto(d, 'facts', fresh));
      return;
    }
    case 'remove': {
      const gone = new Set(op.facts.map((f) => showTerm(atomTerm(f))));
      rewrite(d, 'facts', (a, key) => (gone.has(key) ? undefined : a));
      return;
    }
    case 'replace': {
      const from = showTerm(atomTerm(op.fact));
      const by = atomTerm(op.by);
      if (showTerm(by) === from) return;
      const exists = factStatements(d, 'facts')?.list.some((f) => f.keys.includes(showTerm(by)));
      rewrite(d, 'facts', (a, key) => (key === from ? (exists ? undefined : by) : a));
      return;
    }
    case 'rename': {
      const from = showTerm(term(op.from, 'term'));
      const toTerm = term(op.to, 'term');
      const to = showTerm(toTerm);
      if (from === to) return;
      if (elementsOf(d).has(to)) throw new EditError(`an element named \`${to}\` already exists`);
      const problem = d.problem;
      rewrite(
        d,
        'facts',
        (a) => renameIn(problem, a, from, toTerm),
        (sub, fs, next) => renameInText(problem, sub, fs, from, to, next),
      );
      rewrite(
        d,
        'ports',
        (a) => (showTerm(a) === from ? toTerm : a),
        (_, fs, next) => (fs.raw.length === 1 && next.length === 1 ? to : undefined),
      );
      rewrite(d, 'layout', (a) =>
        a.t === 'fun' && a.name === 'pos' && a.args.length === 3 && showTerm(a.args[0]!) === from
          ? { ...a, args: [toTerm, a.args[1]!, a.args[2]!] }
          : a,
      );
      return;
    }
    case 'port': {
      if (d.block.kind !== 'gadget') throw new EditError('only gadgets have ports');
      const el = term(op.element, 'term');
      const key = showTerm(el);
      const is = d.block.ports.some((p) => p.key === key);
      if (op.on && !is) d.apply(insertInto(d, 'ports', [`${key}.`]));
      if (!op.on && is) rewrite(d, 'ports', (a) => (showTerm(a) === key ? undefined : a));
      return;
    }
    case 'move': {
      const want = new Map<string, Term>();
      for (const p of op.positions) {
        const el = term(p.element, 'term');
        want.set(
          showTerm(el),
          parseTerm(`pos(${showTerm(el)},${Math.round(p.x)},${Math.round(p.y)})`),
        );
      }
      const placed = new Set<string>();
      rewrite(d, 'layout', (a) => {
        if (a.t !== 'fun' || a.name !== 'pos' || a.args.length !== 3) return a;
        const id = showTerm(a.args[0]!);
        const next = want.get(id);
        if (!next) return a;
        // a second entry for the same element would shadow the first
        if (placed.has(id) && showTerm(a) !== showTerm(next)) return undefined;
        placed.add(id);
        return showTerm(a) === showTerm(next) ? a : next;
      });
      const have = new Set(factStatements(d, 'layout')?.list.flatMap((f) => f.keys) ?? []);
      d.apply(
        insertInto(d, 'layout', [...want.values()].filter((t) => !have.has(showTerm(t))).map(stmt)),
      );
      return;
    }
    case 'removeElements': {
      const gone = new Set(op.elements.map((e) => showTerm(term(e, 'term'))));
      const problem = d.problem;
      rewrite(d, 'facts', (a, key) => (mentions(problem, parseTerm(key), gone) ? undefined : a));
      rewrite(d, 'ports', (a) => (gone.has(showTerm(a)) ? undefined : a));
      rewrite(d, 'layout', (a) =>
        a.t === 'fun' && a.name === 'pos' && a.args.length === 3 && gone.has(showTerm(a.args[0]!))
          ? undefined
          : a,
      );
      return;
    }
    case 'materialise': {
      const have = new Set(factStatements(d, 'facts')?.list.flatMap((f) => f.keys) ?? []);
      const fresh = op.facts
        .map((f) => showTerm(atomTerm(f)))
        .filter((k, i, all) => !have.has(k) && all.indexOf(k) === i)
        .map((k) => `${k}.`);
      let first = true;
      for (let guard = 0; guard < 100000; guard++) {
        const sub = d.sub('facts');
        const st = sub && statementsOf(sub).find((s) => s.kind !== 'fact');
        if (!sub || !st) break;
        if (first && fresh.length) {
          const lineStart = sub.body.lastIndexOf('\n', st.start);
          const indent = lineStart >= 0 ? /^[ \t]*/.exec(sub.body.slice(lineStart + 1))![0] : '';
          const joined = lineStart >= 0 ? fresh.join(`\n${indent}`) : fresh.join(' ');
          const end = st.terminated ? st.end : st.start + st.text.length;
          d.apply([{ from: sub.bodyStart + st.start, to: sub.bodyStart + end, insert: joined }]);
        } else d.apply([removeStatement(sub, st)]);
        first = false;
      }
      if (first) d.apply(insertInto(d, 'facts', fresh));
      return;
    }
  }
}

/**
 * Applies edit operations to one block of a project text, in order. `problem`
 * is the block's problem when it is defined in an included file. Offsets of
 * the returned change refer to the text with normalised newlines, which is the
 * text the editor holds. Throws `EditError` when an operation does not apply.
 */
export function editBlock(
  text: string,
  blockName: string,
  ops: EditOp[],
  opts: { fileName?: string; problem?: Problem } = {},
): EditResult {
  const fileName = opts.fileName ?? 'project.gdg';
  const original = new SourceFile(fileName, text).text;
  const d = new Draft(original, fileName, blockName, opts.problem);
  if (d.block.readOnly) throw new EditError(`\`${blockName}\` comes from an included file`);
  for (const op of ops) run(d, op);
  const change = diffText(original, d.text);
  return { text: d.text, ...(change ? { change } : {}) };
}

// ------------------------------------------------------------------ composites

/** A port of a placed instance, as written: `(I, P)`. */
export type PartsPort = [inst: string, port: string];

/**
 * Edit operations of the composite canvas (spec §8, "Canvas for
 * composites"). They write only to `parts`, `ports` and `layout`, by the same
 * rules as the edits of fact blocks: ground facts are added and removed one
 * statement at a time, and atoms produced by rules are never touched.
 */
export type PartsOp =
  /** Place an instance of a gadget; `inst` defaults to a fresh name from the gadget's first letter. */
  | {
      op: 'place';
      gadget: string;
      inst?: string;
      at?: { x: number; y: number };
      /** Parameter values of the new instance (pasting a copied box). */
      params?: Record<string, number>;
    }
  /** Remove an instance with its glue, exposures, parameters and position. */
  | { op: 'removeInstance'; inst: string }
  | { op: 'glue'; a: PartsPort; b: PartsPort }
  | { op: 'unglue'; a: PartsPort; b: PartsPort }
  /** Expose a child port as a port of the composite; the port is declared if it is new. */
  | { op: 'expose'; from: PartsPort; to: string }
  | { op: 'unexpose'; from: PartsPort; to: string }
  /** Rename an instance in `parts`, in `at(I, P)` terms of `facts`, and in `layout`. */
  | { op: 'renameInstance'; from: string; to: string }
  /** Set a parameter of an instance as a `param(I, name, V)` fact; without a value, remove that fact. */
  | { op: 'setParam'; inst: string; name: string; value?: number }
  /**
   * Rename a port of the composite: in `ports`, in the `expose` facts and in
   * the composite's own `facts`. Properties and contracts are other blocks
   * and keep the old name.
   */
  | { op: 'renamePort'; from: string; to: string }
  /** Set box positions in `layout`. */
  | { op: 'move'; positions: { element: string; x: number; y: number }[] };

const pair = (r: PartsPort) =>
  `(${showTerm(term(r[0], 'instance name'))},${showTerm(term(r[1], 'port name'))})`;

/** The instance names of the ground `place` facts and rule-free statements of `parts`. */
function placedNames(d: Draft): Set<string> {
  const out = new Set<string>();
  for (const fs of factStatements(d, 'parts')?.list ?? [])
    for (const k of fs.keys) {
      const a = parseTerm(k);
      if (a.t === 'fun' && a.name === 'place' && a.args.length === 2) out.add(showTerm(a.args[1]!));
    }
  return out;
}

/** Does a `parts` atom mention instance `inst` (as placed, glued, exposed or parameterised)? */
function partsMention(a: Term, inst: string): boolean {
  if (a.t !== 'fun') return false;
  const firstOf = (t: Term | undefined) =>
    t?.t === 'fun' && t.name === '' && t.args.length === 2 ? showTerm(t.args[0]!) : undefined;
  if (a.name === 'place' && a.args.length === 2) return showTerm(a.args[1]!) === inst;
  if (a.name === 'glue' && a.args.length === 2) return a.args.some((x) => firstOf(x) === inst);
  if (a.name === 'expose' && a.args.length === 2) return firstOf(a.args[0]) === inst;
  if (a.name === 'param' && a.args.length === 3) return showTerm(a.args[0]!) === inst;
  return false;
}

/** Replaces instance `from` by `to` wherever a `parts` atom names it. */
function renamePartsAtom(a: Term, from: string, to: Term): Term {
  if (a.t !== 'fun' || !partsMention(a, from)) return a;
  const fix = (t: Term): Term =>
    t.t === 'fun' && t.name === '' && t.args.length === 2 && showTerm(t.args[0]!) === from
      ? { ...t, args: [to, t.args[1]!] }
      : t;
  if (a.name === 'place') return { ...a, args: [a.args[0]!, to] };
  if (a.name === 'glue') return { ...a, args: a.args.map(fix) };
  if (a.name === 'expose') return { ...a, args: [fix(a.args[0]!), a.args[1]!] };
  return { ...a, args: [to, ...a.args.slice(1)] };
}

/** Replaces `at(from, P)` by `at(to, P)` anywhere inside a term. */
function renameAt(t: Term, from: string, to: Term): Term {
  if (t.t !== 'fun') return t;
  const args = t.args.map((x) => renameAt(x, from, to));
  if (t.name === 'at' && args.length === 2 && showTerm(args[0]!) === from) args[0] = to;
  return args.every((x, k) => x === t.args[k]) ? t : { ...t, args };
}

const glueKey = (a: string, b: string) => [a, b].sort().join(' ');

function runParts(d: Draft, op: PartsOp) {
  switch (op.op) {
    case 'place': {
      const g = term(op.gadget, 'gadget name');
      if (g.t !== 'fun' || g.args.length !== 0)
        throw new EditError(`\`${op.gadget}\` is not a gadget name`);
      const taken = placedNames(d);
      const inst = op.inst ?? freshName(kindPrefix(op.gadget), taken);
      const it = showTerm(term(inst, 'instance name'));
      if (it === 'self') throw new EditError('`self` is reserved for the composite’s own facts');
      if (taken.has(it)) throw new EditError(`an instance named \`${it}\` already exists`);
      d.apply(insertInto(d, 'parts', [`place(${showTerm(g)}, ${it}).`]));
      for (const [name, value] of Object.entries(op.params ?? {}))
        runParts(d, { op: 'setParam', inst: it, name, value });
      if (op.at) runParts(d, { op: 'move', positions: [{ element: it, ...op.at }] });
      return;
    }
    case 'setParam': {
      const inst = showTerm(term(op.inst, 'instance name'));
      if (!/^[a-z][A-Za-z0-9_]*$/.test(op.name))
        throw new EditError(`\`${op.name}\` is not a parameter name`);
      if (op.value !== undefined && !Number.isInteger(op.value))
        throw new EditError(`the value of \`${op.name}\` must be an integer`);
      const mine = (a: Term) =>
        a.t === 'fun' &&
        a.name === 'param' &&
        a.args.length === 3 &&
        showTerm(a.args[0]!) === inst &&
        showTerm(a.args[1]!) === op.name;
      const value = op.value;
      // an existing fact takes the new value in its place
      rewrite(d, 'parts', (a) => {
        if (!mine(a) || a.t !== 'fun') return a;
        if (value === undefined) return undefined;
        const now = a.args[2]!;
        return now.t === 'num' && now.v === value
          ? a
          : { ...a, args: [a.args[0]!, a.args[1]!, { t: 'num', v: value }] };
      });
      const found = (factStatements(d, 'parts')?.list ?? []).some((fs) =>
        fs.keys.includes(`param(${inst},${op.name},${value})`),
      );
      if (value !== undefined && !found) {
        if (!placedNames(d).has(inst))
          throw new EditError(`no instance named \`${inst}\` is placed by a fact`);
        d.apply(insertInto(d, 'parts', [`param(${inst}, ${op.name}, ${value}).`]));
      }
      return;
    }
    case 'renamePort': {
      const from = showTerm(term(op.from, 'port name'));
      const toTerm = term(op.to, 'port name');
      const to = showTerm(toTerm);
      if (from === to) return;
      const block = d.block;
      if (block.kind !== 'gadget' || !block.ports.some((p) => p.key === from))
        throw new EditError(`\`${from}\` is not a port of \`${block.name}\``);
      if (block.ports.some((p) => p.key === to))
        throw new EditError(`a port named \`${to}\` already exists`);
      const problem = d.problem;
      rewrite(
        d,
        'ports',
        (a) => (showTerm(a) === from ? toTerm : a),
        (_, fs, next) => (fs.raw.length === 1 && next.length === 1 ? to : undefined),
      );
      rewrite(d, 'parts', (a) =>
        a.t === 'fun' && a.name === 'expose' && a.args.length === 2 && showTerm(a.args[1]!) === from
          ? { ...a, args: [a.args[0]!, toTerm] }
          : a,
      );
      rewrite(
        d,
        'facts',
        (a) => renameIn(problem, a, from, toTerm),
        (sub, fs, next) => renameInText(problem, sub, fs, from, to, next),
      );
      return;
    }
    case 'removeInstance': {
      const inst = showTerm(term(op.inst, 'instance name'));
      rewrite(d, 'parts', (a) => (partsMention(a, inst) ? undefined : a));
      rewrite(d, 'layout', (a) =>
        a.t === 'fun' && a.name === 'pos' && a.args.length === 3 && showTerm(a.args[0]!) === inst
          ? undefined
          : a,
      );
      return;
    }
    case 'glue': {
      const a = pair(op.a);
      const b = pair(op.b);
      if (a === b) throw new EditError('a port cannot be glued to itself');
      const have = new Set(
        (factStatements(d, 'parts')?.list ?? []).flatMap((fs) =>
          fs.keys.flatMap((k) => {
            const t = parseTerm(k);
            return t.t === 'fun' && t.name === 'glue' && t.args.length === 2
              ? [glueKey(showTerm(t.args[0]!), showTerm(t.args[1]!))]
              : [];
          }),
        ),
      );
      if (have.has(glueKey(a, b))) return;
      d.apply(insertInto(d, 'parts', [`glue(${a}, ${b}).`]));
      return;
    }
    case 'unglue': {
      const want = glueKey(pair(op.a), pair(op.b));
      rewrite(d, 'parts', (t) =>
        t.t === 'fun' &&
        t.name === 'glue' &&
        t.args.length === 2 &&
        glueKey(showTerm(t.args[0]!), showTerm(t.args[1]!)) === want
          ? undefined
          : t,
      );
      return;
    }
    case 'expose': {
      const from = pair(op.from);
      const q = showTerm(term(op.to, 'port name'));
      const fact = `expose(${from},${q})`;
      const have = new Set(factStatements(d, 'parts')?.list.flatMap((f) => f.keys) ?? []);
      if (!have.has(fact)) d.apply(insertInto(d, 'parts', [`expose(${from}, ${q}).`]));
      const block = d.block;
      if (block.kind === 'gadget' && !block.ports.some((p) => p.key === q))
        d.apply(insertInto(d, 'ports', [`${q}.`]));
      return;
    }
    case 'unexpose': {
      const fact = `expose(${pair(op.from)},${showTerm(term(op.to, 'port name'))})`;
      rewrite(d, 'parts', (a, key) => (key === fact ? undefined : a));
      return;
    }
    case 'renameInstance': {
      const from = showTerm(term(op.from, 'instance name'));
      const toTerm = term(op.to, 'instance name');
      const to = showTerm(toTerm);
      if (from === to) return;
      if (to === 'self') throw new EditError('`self` is reserved for the composite’s own facts');
      if (placedNames(d).has(to)) throw new EditError(`an instance named \`${to}\` already exists`);
      rewrite(d, 'parts', (a) => renamePartsAtom(a, from, toTerm));
      rewrite(d, 'facts', (a) => renameAt(a, from, toTerm));
      rewrite(d, 'layout', (a) =>
        a.t === 'fun' && a.name === 'pos' && a.args.length === 3 && showTerm(a.args[0]!) === from
          ? { ...a, args: [toTerm, a.args[1]!, a.args[2]!] }
          : a,
      );
      return;
    }
    case 'move':
      run(d, op);
      return;
  }
}

/**
 * Applies composite-canvas operations to one composite of a project text, in
 * order, like `editBlock`. Throws `EditError` when an operation does not apply.
 */
export function editParts(
  text: string,
  blockName: string,
  ops: PartsOp[],
  opts: { fileName?: string; problem?: Problem } = {},
): EditResult {
  const fileName = opts.fileName ?? 'project.gdg';
  const original = new SourceFile(fileName, text).text;
  const d = new Draft(original, fileName, blockName, opts.problem, true);
  if (d.block.readOnly) throw new EditError(`\`${blockName}\` comes from an included file`);
  for (const op of ops) runParts(d, op);
  const change = diffText(original, d.text);
  return { text: d.text, ...(change ? { change } : {}) };
}
