// Source files and the shared scanner (spec §3, "Lexical rules").
//
// Every parser in core works on a *masked* copy of the text: comments, the
// contents of strings and the bodies of `#script … #end.` sections are
// replaced by spaces (newlines are kept). Offsets, lines and columns therefore
// agree between the original and the masked text, and brace matching or
// statement splitting on the masked text can never be confused by a `}` or a
// `.` inside a comment, a string or a Lua script.

/** A span of text in one source file, as offsets into its normalised text. */
export interface Span {
  file: string;
  start: number;
  end: number;
}

export interface Position {
  line: number; // 1-based
  col: number; // 1-based, in UTF-16 code units
}

export interface ScanProblem {
  offset: number;
  message: string;
}

/** Replaces comments, string contents and script bodies by spaces. */
export function maskTrivia(text: string): { masked: string; problems: ScanProblem[] } {
  const out = text.split('');
  const problems: ScanProblem[] = [];
  const n = text.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '%') {
      if (text[i + 1] === '*') {
        const end = text.indexOf('*%', i + 2);
        if (end < 0) problems.push({ offset: i, message: 'unterminated block comment `%*`' });
        const stop = end < 0 ? n : end + 2;
        blank(i, stop);
        i = stop;
      } else {
        const end = text.indexOf('\n', i);
        const stop = end < 0 ? n : end;
        blank(i, stop);
        i = stop;
      }
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (j >= n || text[j] !== '"') {
        problems.push({ offset: i, message: 'unterminated string' });
        blank(i + 1, Math.min(j, n));
        i = Math.min(j, n);
        continue;
      }
      blank(i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === '#' && text.startsWith('#script', i)) {
      const close = text.indexOf(')', i);
      const end = text.indexOf('#end.', i);
      if (end < 0) {
        problems.push({ offset: i, message: 'unterminated `#script` section (missing `#end.`)' });
        blank(close < 0 ? i + 7 : close + 1, n);
        i = n;
        continue;
      }
      const from = close >= 0 && close < end ? close + 1 : i + 7;
      blank(from, end);
      i = end + 5;
      continue;
    }
    i++;
  }
  return { masked: out.join(''), problems };
}

/** One project file, with its line index and masked text. */
export class SourceFile {
  readonly text: string;
  readonly masked: string;
  readonly scanProblems: ScanProblem[];
  private readonly lineStarts: number[];

  constructor(
    readonly name: string,
    text: string,
    /** Blocks of included files are read-only in the app (spec §3, Includes). */
    readonly included = false,
  ) {
    // offsets are into the normalised text: one newline convention, no BOM
    this.text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const { masked, problems } = maskTrivia(this.text);
    this.masked = masked;
    this.scanProblems = problems;
    this.lineStarts = [0];
    for (let k = 0; k < this.text.length; k++)
      if (this.text[k] === '\n') this.lineStarts.push(k + 1);
  }

  position(offset: number): Position {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: offset - this.lineStarts[lo]! + 1 };
  }

  span(start: number, end: number): Span {
    return { file: this.name, start, end };
  }
}

/**
 * Converts a 1-based column counted in UTF-8 bytes (clingo's convention) to
 * one counted in UTF-16 code units, for the given line of text.
 */
export function byteColToCharCol(lineText: string, byteCol: number): number {
  let bytes = 0;
  let k = 0;
  while (k < lineText.length && bytes < byteCol - 1) {
    const cp = lineText.codePointAt(k)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    k += cp > 0xffff ? 2 : 1;
  }
  return k + 1;
}

/** Index of the brace matching the `{` at `open`, in masked text; -1 if none. */
export function matchBrace(masked: string, open: number, limit = masked.length): number {
  let depth = 0;
  for (let k = open; k < limit; k++) {
    const c = masked[k];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/**
 * Splits masked text at top-level occurrences of the separator characters
 * (outside parentheses, brackets and braces). Returns [start, end) ranges.
 */
export function splitTopLevel(
  masked: string,
  seps: string,
  from = 0,
  to = masked.length,
): [number, number][] {
  const parts: [number, number][] = [];
  let depth = 0;
  let start = from;
  for (let k = from; k < to; k++) {
    const c = masked[k]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && seps.includes(c)) {
      parts.push([start, k]);
      start = k + 1;
    }
  }
  parts.push([start, to]);
  return parts;
}
