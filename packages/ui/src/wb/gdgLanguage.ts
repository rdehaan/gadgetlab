// Syntax highlighting for `.gdg` files (spec §8, "Text editor"): the block
// layer, clingo inside sub-block bodies, and property formulas. A stream
// tokenizer tracks brace depth: depth 0 is the block layer, depth 1 the
// inside of a block (sub-block names, layer statements, formulas), and depth
// 2 or more a clingo body. Highlighting only; nothing here affects meaning.
import { HighlightStyle, StreamLanguage, type StringStream } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { BLOCK_KINDS, RESERVED, SUB_BLOCKS } from '@gadgetlab/core';

const HEADER_WORDS = new Set([
  ...BLOCK_KINDS,
  'gadgetlab',
  'include',
  'composite',
  'stub',
  'on',
  'exact',
  'sound',
  'complete',
  'for',
  'in',
  'by',
  'with',
]);
const SUB_NAMES = new Set(
  Object.values(SUB_BLOCKS).flatMap((l) => l.flatMap((s) => s.name.split(' '))),
);
const LAYER_WORDS = new Set([
  'mode',
  'limit',
  'sample',
  'seed',
  'timeout',
  'expect',
  'witnesses',
  'instances',
  'from',
]);
const FORMULA_WORDS = new Set(['forall', 'exists', 'sat', 'forced', 'qsat', 'in']);
const RESERVED_NAMES = new Set(RESERVED.map((r) => r.name));

interface GdgState {
  depth: number;
  inBlockComment: boolean;
  inScript: boolean;
}

function token(stream: StringStream, state: GdgState): string | null {
  if (state.inBlockComment) {
    if (stream.skipTo('*%')) {
      stream.match('*%');
      state.inBlockComment = false;
    } else stream.skipToEnd();
    return 'comment';
  }
  if (state.inScript) {
    if (stream.match('#end.')) {
      state.inScript = false;
      return 'meta';
    }
    if (stream.skipTo('#end.')) return 'string';
    stream.skipToEnd();
    return 'string';
  }
  if (stream.eatSpace()) return null;
  if (stream.match('%*')) {
    state.inBlockComment = true;
    return 'comment';
  }
  if (stream.peek() === '%') {
    stream.skipToEnd();
    return 'comment';
  }
  if (stream.peek() === '"') {
    stream.next();
    let escaped = false;
    for (let c = stream.next(); c !== undefined && c !== null; c = stream.next()) {
      if (c === '"' && !escaped) break;
      escaped = c === '\\' && !escaped;
    }
    return 'string';
  }
  if (stream.match('#script')) {
    stream.match(/^\s*\(\w+\)/);
    state.inScript = true;
    return 'meta';
  }
  if (stream.match(/^#\w+/)) return 'meta';
  const ch = stream.peek()!;
  if (ch === '{') {
    stream.next();
    state.depth++;
    return 'brace';
  }
  if (ch === '}') {
    stream.next();
    state.depth = Math.max(0, state.depth - 1);
    return 'brace';
  }
  if (stream.match(/^-?\d+/)) return 'number';
  if (stream.match(/^(:-|:~|<->|->|<=|>=|!=|\.\.|[=<>!&|;:,.+*/\\-])/)) return 'operator';
  if (stream.match(/^_?[A-Z][A-Za-z0-9_']*/) || stream.match(/^_(?![A-Za-z0-9])/))
    return 'variable';
  const word = stream.match(/^_*[a-z][A-Za-z0-9_']*/) as RegExpMatchArray | null;
  if (word) {
    const w = word[0];
    if (state.depth === 0) {
      if (HEADER_WORDS.has(w)) return 'keyword';
      return 'definition';
    }
    if (state.depth === 1) {
      if (SUB_NAMES.has(w) && /^\s*(\w+\s*)?\{/.test(stream.string.slice(stream.pos)))
        return 'heading';
      if (FORMULA_WORDS.has(w) || LAYER_WORDS.has(w)) return 'keyword';
    }
    if (w === 'not') return 'keyword';
    if (RESERVED_NAMES.has(w)) return 'special';
    return 'atom';
  }
  stream.next();
  return null;
}

export const gdgLanguage = StreamLanguage.define<GdgState>({
  name: 'gdg',
  startState: () => ({ depth: 0, inBlockComment: false, inScript: false }),
  copyState: (s) => ({ ...s }),
  token,
  languageData: { commentTokens: { line: '%', block: { open: '%*', close: '*%' } } },
  tokenTable: {
    comment: t.comment,
    string: t.string,
    meta: t.meta,
    brace: t.brace,
    number: t.number,
    operator: t.operator,
    variable: t.variableName,
    keyword: t.keyword,
    definition: t.definition(t.variableName),
    heading: t.heading,
    special: t.special(t.variableName),
    atom: t.atom,
  },
});

/** Colours come from CSS variables, so light and dark themes follow the system. */
export const gdgHighlight = HighlightStyle.define([
  { tag: t.comment, color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: t.string, color: 'var(--hl-string)' },
  { tag: t.meta, color: 'var(--hl-meta)' },
  { tag: t.number, color: 'var(--hl-number)' },
  { tag: t.operator, color: 'var(--hl-operator)' },
  { tag: t.variableName, color: 'var(--hl-variable)' },
  { tag: t.keyword, color: 'var(--hl-keyword)', fontWeight: '600' },
  { tag: t.definition(t.variableName), color: 'var(--hl-definition)', fontWeight: '600' },
  { tag: t.heading, color: 'var(--hl-heading)', fontWeight: '600' },
  { tag: t.special(t.variableName), color: 'var(--hl-special)' },
  { tag: t.atom, color: 'var(--hl-atom)' },
  { tag: t.brace, color: 'var(--hl-operator)' },
]);
