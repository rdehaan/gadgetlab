// Review notes (M19): the review loop between a human author and an AI.
//
// The author writes a proof sketch on paper; an AI turns it into a project
// with notes (questions, highlights, change requests); the author reads it in
// the app, answers and adds notes; the AI makes the next version. The notes
// live in the project file itself, as clingo comments with a small fixed
// syntax, so the language of spec §3 to §7 is unchanged: clingo and every
// check ignore them, and editing a note never makes a check stale.
//
// A note line is a line whose first non-blank characters are `%@`:
//
//   %@ round 2 (ai): Added the OR gadget; answered #q1.
//   %@ sketch S1: Every variable x becomes a `varg` gadget.
//   %@ implements S1
//   %@ question #q1 (ai, open) [S2]: Should the palette be shared?
//   %@   A continuation line: `%@` and at least two spaces.
//   %@ reply #q1 (human): Yes, one palette for the whole image.
//   %@ checked 2: or2_iff=verified:3f9a0c1d small=tested:77aa01b2
//
// A header is `%@`, one space, a keyword. A continuation line is `%@` and at
// least two spaces (or `%@` alone, an empty line of the text). The full
// grammar is in the AI reference, part "Review notes".
import type { TextChange } from './edits';
import type { Block, Project, ProjectDiagnostic } from './model';
import { diagAt } from './model';
import { statementsOf } from './lint';
import type { ObjectReport } from './check';
import type { Provenance } from './flatten';
import { evidenceLines } from './evidence';
import type { SourceFile } from './source';

export const NOTE_KINDS = ['question', 'note', 'highlight', 'change', 'todo'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export type NoteAuthor = 'ai' | 'human';
export type NoteStatus = 'open' | 'resolved';

/** Kinds that are open until resolved; notes and highlights carry no status unless given one. */
export const OPEN_BY_DEFAULT: readonly NoteKind[] = ['question', 'change', 'todo'];

/** Offsets into the root file. */
export interface NoteSpan {
  start: number;
  end: number;
}

export interface NoteReply {
  author: NoteAuthor;
  text: string;
  line: number;
  span: NoteSpan;
}

export interface NoteThread {
  id: string;
  kind: NoteKind;
  author: NoteAuthor;
  status?: NoteStatus;
  /** Sketch steps it refers to, such as `S2`. */
  steps: string[];
  text: string;
  /** Line of the header (1-based) and the span of the header and its continuation lines. */
  line: number;
  span: NoteSpan;
  /** The span of the parenthesised `(author, status)` in the header. */
  metaSpan: NoteSpan;
  replies: NoteReply[];
  /** The block the note is attached to; absent for a project-level note. */
  block?: string;
  /** For a note inside a block body: the line it points at (the next line that is not a comment). */
  anchorLine?: number;
  /**
   * M22: the last line of the range a note points at, when an `%@ end #<id>` line closes it;
   * the range is then every line from `anchorLine` to here.
   */
  anchorEnd?: number;
}

export interface SketchStep {
  step: string;
  text: string;
  line: number;
  span: NoteSpan;
}

export interface Round {
  n: number;
  author: NoteAuthor;
  text: string;
  line: number;
  span: NoteSpan;
}

export interface CheckedStamp {
  round: number;
  /** By block name: its status and the hash of its text when it was checked. */
  entries: Map<string, { status: string; hash: string }>;
  span: NoteSpan;
}

export interface NoteProblem {
  message: string;
  span: NoteSpan;
}

export interface NotesDoc {
  rounds: Round[];
  /** The current revision: the number of the last round, 0 without rounds. */
  revision: number;
  sketch: SketchStep[];
  /** By block name: the sketch steps it implements. */
  implements: Map<string, string[]>;
  threads: NoteThread[];
  checked?: CheckedStamp;
  problems: NoteProblem[];
  /** True when the file has any note line. */
  any: boolean;
}

/** One line of a note: where it is and what kind of line. */
interface RawLine {
  line: number;
  start: number;
  end: number;
  /** The text after `%@`. */
  rest: string;
  indent: string;
}

const STEP = /^S[0-9][0-9A-Za-z.]*$/;

/** Whose word a thread waits for: the other side of its last word (a reply's, else its own). */
export function nextSpeaker(t: NoteThread): NoteAuthor {
  return (t.replies.at(-1)?.author ?? t.author) === 'human' ? 'ai' : 'human';
}

/** True if a line (its text) is a note line. */
export function isNoteLine(line: string): boolean {
  return /^\s*%@/.test(line);
}

/** The note lines of a file: lines whose first non-blank characters are `%@`, outside strings. */
function noteLines(file: SourceFile): RawLine[] {
  const out: RawLine[] = [];
  const text = file.text;
  let start = 0;
  let line = 1;
  while (start <= text.length) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    const m = /^(\s*)%@(.*)$/.exec(text.slice(start, end));
    // `%` must start a comment: the masked text blanks it
    if (m && file.masked[start + m[1]!.length] === ' ')
      out.push({ line, start, end, rest: m[2]!, indent: m[1]! });
    start = end + 1;
    line++;
  }
  return out;
}

/** Splits `#q1 (ai, open) [S1, S2]: text` into its parts. */
function parseHeader(rest: string): {
  id?: string;
  meta?: { words: string[]; offset: number; length: number };
  steps: string[];
  text: string;
  error?: string;
} {
  let s = rest;
  let offset = 0;
  const skip = () => {
    const w = /^\s*/.exec(s)![0].length;
    s = s.slice(w);
    offset += w;
  };
  skip();
  let id: string | undefined;
  const idm = /^#[A-Za-z0-9_-]+/.exec(s);
  if (idm) {
    id = idm[0].slice(1);
    s = s.slice(idm[0].length);
    offset += idm[0].length;
    skip();
  }
  let meta: { words: string[]; offset: number; length: number } | undefined;
  if (s.startsWith('(')) {
    const close = s.indexOf(')');
    if (close < 0) return { steps: [], text: '', error: 'the `(` of the header is not closed' };
    meta = {
      words: s
        .slice(1, close)
        .split(',')
        .map((w) => w.trim())
        .filter(Boolean),
      offset,
      length: close + 1,
    };
    s = s.slice(close + 1);
    offset += close + 1;
    skip();
  }
  let steps: string[] = [];
  if (s.startsWith('[')) {
    const close = s.indexOf(']');
    if (close < 0) return { steps: [], text: '', error: 'the `[` of the header is not closed' };
    steps = s
      .slice(1, close)
      .split(',')
      .map((w) => w.trim())
      .filter(Boolean);
    s = s.slice(close + 1);
    skip();
  }
  let text = '';
  if (s.startsWith(':')) text = s.slice(1).trim();
  else if (s.trim()) return { steps, text: '', error: 'expected `:` before the text of the note' };
  return { ...(id ? { id } : {}), ...(meta ? { meta } : {}), steps, text };
}

/** Joins continuation lines: `%@` alone is an empty line, otherwise the text after the indentation. */
function joinText(first: string, more: string[]): string {
  const lines = [first, ...more.map((m) => m.trim())];
  // paragraphs: an empty line stays, other lines join with a space
  const out: string[] = [];
  let para: string[] = [];
  for (const l of lines) {
    if (l === '') {
      if (para.length) out.push(para.join(' '));
      para = [];
      out.push('');
    } else para.push(l);
  }
  if (para.length) out.push(para.join(' '));
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The block whose span holds an offset, and the next block after it. */
function locate(blocks: Block[], offset: number): { inside?: Block; next?: Block } {
  let next: Block | undefined;
  for (const b of blocks) {
    if (b.span.start <= offset && offset < b.span.end) return { inside: b };
    if (b.span.start > offset && (!next || b.span.start < next.span.start)) next = b;
  }
  return next ? { next } : {};
}

/** The first line after `from` that is neither blank nor a comment, before `limit`. */
function anchorAfter(file: SourceFile, from: number, limit: number): number | undefined {
  let k = from;
  while (k < limit) {
    let end = file.text.indexOf('\n', k);
    if (end < 0 || end > limit) end = limit;
    if (file.masked.slice(k, end).trim() !== '' && file.masked.slice(k, end).trim() !== '}')
      return file.position(k).line;
    if (file.masked.slice(k, end).trim() === '}') return undefined;
    k = end + 1;
  }
  return undefined;
}

/** Reads the notes of the root file of a project. */
export function parseNotes(project: Project): NotesDoc {
  const file = project.files[0];
  const doc: NotesDoc = {
    rounds: [],
    revision: 0,
    sketch: [],
    implements: new Map(),
    threads: [],
    problems: [],
    any: false,
  };
  if (!file) return doc;
  const blocks = project.blocks.filter((b) => b.file === file);
  const raw = noteLines(file);
  doc.any = raw.length > 0;
  const problem = (message: string, span: NoteSpan) => doc.problems.push({ message, span });
  const byId = new Map<string, NoteThread>();
  const replies: { id: string; reply: NoteReply }[] = [];
  const ends: { id: string; line: number; span: NoteSpan; block?: string | undefined }[] = [];
  for (let k = 0; k < raw.length; k++) {
    const r = raw[k]!;
    if (r.rest === '' || /^(\s\s|\t)/.test(r.rest)) {
      problem('a continuation line must follow a note header', { start: r.start, end: r.end });
      continue;
    }
    if (!r.rest.startsWith(' ')) {
      problem('write one space after `%@`, then a keyword', { start: r.start, end: r.end });
      continue;
    }
    // the continuation lines of this header
    const more: string[] = [];
    let last = r;
    while (k + 1 < raw.length) {
      const n = raw[k + 1]!;
      if (n.line !== last.line + 1) break;
      if (n.rest !== '' && !/^(\s\s|\t)/.test(n.rest)) break;
      more.push(n.rest);
      last = n;
      k++;
    }
    const span = { start: r.start, end: last.end };
    const body = r.rest.slice(1);
    const kw = /^[a-z]+/.exec(body)?.[0] ?? '';
    const after = body.slice(kw.length);
    const where = locate(blocks, r.start);
    if (kw === 'round') {
      const m = /^\s+(\d+)\s*\(\s*(ai|human)\s*\)\s*:\s*(.*)$/.exec(after);
      if (!m) {
        problem('a round reads `%@ round <n> (ai|human): <what changed>`', span);
        continue;
      }
      doc.rounds.push({
        n: Number(m[1]),
        author: m[2] as NoteAuthor,
        text: joinText(m[3]!, more),
        line: r.line,
        span,
      });
      continue;
    }
    if (kw === 'sketch') {
      const m = /^\s+(\S+?)\s*:\s*(.*)$/.exec(after);
      if (!m || !STEP.test(m[1]!)) {
        problem(
          'a sketch step reads `%@ sketch S<n>: <text>`, with steps such as S1, S2a or S3.1',
          span,
        );
        continue;
      }
      if (doc.sketch.some((s) => s.step === m[1]))
        problem(`the sketch step ${m[1]} is defined twice`, span);
      doc.sketch.push({ step: m[1]!, text: joinText(m[2]!, more), line: r.line, span });
      continue;
    }
    if (kw === 'implements') {
      const steps = after
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const target = where.inside ?? where.next;
      if (!target) {
        problem(
          '`implements` must stand before or inside the block that implements the steps',
          span,
        );
        continue;
      }
      if (steps.length === 0 || steps.some((s) => !STEP.test(s))) {
        problem('`implements` lists sketch steps, such as `%@ implements S1, S2`', span);
        continue;
      }
      doc.implements.set(target.name, [...(doc.implements.get(target.name) ?? []), ...steps]);
      continue;
    }
    if (kw === 'end') {
      // M22: `%@ end #<id>` closes the range of lines a note inside a block points at
      const m = /^\s+#([A-Za-z0-9_-]+)\s*$/.exec(after);
      if (!m) {
        problem('an end line reads `%@ end #<id>`', span);
        continue;
      }
      ends.push({ id: m[1]!, line: r.line, span, block: where.inside?.name });
      continue;
    }
    if (kw === 'checked') {
      const m = /^\s+(\d+)\s*:\s*(.*)$/.exec(after);
      if (!m) {
        problem('a stamp reads `%@ checked <round>: name=status:hash …`', span);
        continue;
      }
      const entries = new Map<string, { status: string; hash: string }>();
      for (const e of [m[2]!, ...more].join(' ').split(/\s+/).filter(Boolean)) {
        const em = /^([a-z][A-Za-z0-9_]*)=([a-z-]+):([0-9a-f]+)$/.exec(e);
        if (em) entries.set(em[1]!, { status: em[2]!, hash: em[3]! });
        else problem(`\`${e}\` is not \`name=status:hash\``, span);
      }
      if (doc.checked) problem('the file has two `checked` stamps; the last one counts', span);
      doc.checked = { round: Number(m[1]), entries, span };
      continue;
    }
    if (kw === 'reply') {
      const h = parseHeader(after);
      if (h.error || !h.id) {
        problem(h.error ?? 'a reply reads `%@ reply #<id> (ai|human): <text>`', span);
        continue;
      }
      const author = h.meta?.words[0];
      if (author !== 'ai' && author !== 'human') {
        problem('a reply names its author: `(ai)` or `(human)`', span);
        continue;
      }
      replies.push({
        id: h.id,
        reply: { author, text: joinText(h.text, more), line: r.line, span },
      });
      continue;
    }
    if ((NOTE_KINDS as readonly string[]).includes(kw)) {
      const h = parseHeader(after);
      if (h.error) {
        problem(h.error, span);
        continue;
      }
      if (!h.id) {
        problem(`a ${kw} needs an id: \`%@ ${kw} #<id> (ai|human): …\``, span);
        continue;
      }
      const words = h.meta?.words ?? [];
      const author = words[0];
      if (author !== 'ai' && author !== 'human') {
        problem('a note names its author first: `(ai)` or `(human)`', span);
        continue;
      }
      const status = words[1];
      if (status !== undefined && status !== 'open' && status !== 'resolved') {
        problem(`the status of a note is \`open\` or \`resolved\`, not \`${status}\``, span);
        continue;
      }
      if (byId.has(h.id)) {
        problem(`the id #${h.id} is used twice`, span);
        continue;
      }
      const metaStart = r.start + r.indent.length + 2 + 1 + kw.length + h.meta!.offset;
      const t: NoteThread = {
        id: h.id,
        kind: kw as NoteKind,
        author,
        ...(status
          ? { status }
          : OPEN_BY_DEFAULT.includes(kw as NoteKind)
            ? { status: 'open' as const }
            : {}),
        steps: h.steps,
        text: joinText(h.text, more),
        line: r.line,
        span,
        metaSpan: { start: metaStart, end: metaStart + h.meta!.length },
        replies: [],
      };
      const target = where.inside ?? where.next;
      if (target && !(where.next && isProjectLevel(file, r.start, where.next))) {
        t.block = target.name;
        if (where.inside) {
          const a = anchorAfter(file, last.end + 1, where.inside.span.end);
          if (a !== undefined) t.anchorLine = a;
        }
      }
      byId.set(h.id, t);
      doc.threads.push(t);
      continue;
    }
    problem(
      `unknown note keyword \`${kw || body.trim().split(/\s/)[0]}\`: use round, sketch, implements, ${NOTE_KINDS.join(', ')}, reply, end or checked`,
      span,
    );
  }
  for (const { id, reply } of replies) {
    const t = byId.get(id);
    if (!t) problem(`a reply to #${id}, but no note has that id`, reply.span);
    else t.replies.push(reply);
  }
  for (const t of doc.threads) t.replies.sort((a, b) => a.span.start - b.span.start);
  for (const e of ends) {
    const t = byId.get(e.id);
    if (!t) problem(`an end of #${e.id}, but no note has that id`, e.span);
    else if (t.anchorLine === undefined || e.block !== t.block || e.line <= t.anchorLine)
      problem(`the end of #${e.id} must stand after the note, inside the same block`, e.span);
    else if (t.anchorEnd !== undefined) problem(`#${e.id} is ended twice`, e.span);
    else {
      // the last line before the end marker that is not a note line
      let last = e.line - 1;
      while (last > t.anchorLine && isNoteLine(file.text.split('\n')[last - 1] ?? '')) last--;
      t.anchorEnd = last;
    }
  }
  const steps = new Set(doc.sketch.map((s) => s.step));
  if (steps.size) {
    for (const t of doc.threads)
      for (const s of t.steps)
        if (!steps.has(s))
          problem(`#${t.id} refers to ${s}, which the sketch does not define`, t.span);
    for (const [b, ss] of doc.implements)
      for (const s of ss)
        if (!steps.has(s))
          problem(
            `\`${b}\` implements ${s}, which the sketch does not define`,
            blockSpan(project, b),
          );
  }
  doc.revision = doc.rounds.reduce((n, r) => Math.max(n, r.n), 0);
  return doc;
}

function blockSpan(project: Project, name: string): NoteSpan {
  const b = project.byName.get(name);
  return b ? { start: b.nameSpan.start, end: b.nameSpan.end } : { start: 0, end: 0 };
}

/**
 * A note between blocks belongs to the next block unless a blank line
 * separates them: a note followed by an empty line is about the project.
 */
function isProjectLevel(file: SourceFile, offset: number, next: Block): boolean {
  const between = file.text.slice(offset, next.span.start);
  // the note's own lines, then the gap to the block
  const lines = between.split('\n');
  let k = 0;
  while (k < lines.length && isNoteLine(lines[k]!)) k++;
  return lines.slice(k, -1).some((l) => l.trim() === '');
}

/**
 * M22: the elements of a block's facts that open notes point at: the
 * elements of the ground facts produced by the statements on a note's lines.
 * For the canvas, which marks them.
 */
export function noteMarkers(
  project: Project,
  doc: NotesDoc,
  block: string,
  facts: { args: string[]; pred: string; statements: number[] }[],
): Map<string, NoteThread[]> {
  const out = new Map<string, NoteThread[]>();
  const b = project.byName.get(block);
  const sub = b?.subs.find((x) => x.name === 'facts');
  if (!b || !sub || b.file !== project.files[0]) return out;
  const threads = doc.threads.filter(
    (t) => t.block === block && t.anchorLine !== undefined && t.status !== 'resolved',
  );
  if (!threads.length) return out;
  const problem =
    b.kind === 'instance' || b.kind === 'gadget' ? project.byName.get(b.problem.name) : undefined;
  const sig = problem?.kind === 'problem' ? problem.instanceSig : [];
  // the line of each fact statement of the sub-block
  const stmts = statementsOf(sub);
  const lineOf = stmts.map((st) => sub.file.position(sub.bodyStart + st.start).line);
  for (const t of threads) {
    const from = t.anchorLine!;
    const to = t.anchorEnd ?? from;
    for (const f of facts) {
      if (!f.statements.some((k) => lineOf[k]! >= from && lineOf[k]! <= to)) continue;
      const decl = sig.find((d) => d.name === f.pred && d.args.length === f.args.length);
      f.args.forEach((a, k) => {
        if (decl && decl.args[k] !== 'elem') return;
        const list = out.get(a) ?? [];
        if (!list.includes(t)) list.push(t);
        out.set(a, list);
      });
    }
  }
  return out;
}

/** The note problems as lint warnings (L20). */
export function noteDiagnostics(project: Project, doc = parseNotes(project)): ProjectDiagnostic[] {
  const file = project.files[0];
  if (!file) return [];
  return doc.problems.map((p) =>
    diagAt(file, p.span.start, p.span.end, 'warning', p.message, { code: 'L20' }),
  );
}

// ---------------------------------------------------------------------------
// Hashes and statuses

/** A block's text without its note lines: what a note never changes. */
export function withoutNotes(text: string): string {
  return text
    .split('\n')
    .filter((l) => !isNoteLine(l))
    .join('\n');
}

/** A short hash (FNV-1a, 32 bits) of a block's text without note lines and trailing blanks. */
export function blockHash(project: Project, name: string): string {
  const b = project.byName.get(name);
  if (!b) return '0';
  const text = withoutNotes(b.file.text.slice(b.span.start, b.span.end))
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n');
  let h = 0x811c9dc5;
  for (let k = 0; k < text.length; k++) {
    h ^= text.charCodeAt(k);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** What changed since the stamp of the last round: per block, its status then and now. */
export interface OverviewEntry {
  name: string;
  kind: Block['kind'];
  /** Status at the stamp, absent for a block that is new since. */
  before?: string;
  /** Status now, absent for a block that is gone, or not yet checked. */
  after?: string;
  /** The block's text changed (note lines aside), or it is new or gone. */
  changed: boolean;
  /** New since the stamp, or gone since. */
  added: boolean;
  removed: boolean;
}

export function reviewOverview(
  project: Project,
  doc: NotesDoc,
  statuses: Map<string, string>,
): { round?: number; entries: OverviewEntry[] } {
  const file = project.files[0];
  const blocks = project.blocks.filter((b) => b.file === file);
  const stamp = doc.checked;
  const entries: OverviewEntry[] = [];
  for (const b of blocks) {
    const then = stamp?.entries.get(b.name);
    const now = statuses.get(b.name);
    entries.push({
      name: b.name,
      kind: b.kind,
      ...(then && then.status !== 'none' ? { before: then.status } : {}),
      ...(now ? { after: now } : {}),
      changed: stamp ? !then || then.hash !== blockHash(project, b.name) : false,
      added: Boolean(stamp && !then),
      removed: false,
    });
  }
  for (const [name, then] of stamp?.entries ?? [])
    if (!project.byName.has(name))
      entries.push({
        name,
        kind: 'gadget',
        ...(then.status !== 'none' ? { before: then.status } : {}),
        changed: true,
        added: false,
        removed: true,
      });
  return { ...(stamp ? { round: stamp.round } : {}), entries };
}

// ---------------------------------------------------------------------------
// Edits: each is one text change, applied through the editor (one undo step)

const WIDTH = 92;

/** Note lines for a header and its text, wrapped, with continuation lines. */
export function noteText(header: string, text: string, indent = ''): string {
  const paras = text.trim().split(/\n\s*\n/);
  const out: string[] = [];
  let line = `${indent}%@ ${header}`;
  const first = paras.shift() ?? '';
  const flush = (words: string[], start: string) => {
    let l = start;
    for (const w of words) {
      if (l.length + 1 + w.length > WIDTH && l.trim() !== start.trim()) {
        out.push(l);
        l = `${indent}%@   ${w}`;
      } else l += ` ${w}`;
    }
    out.push(l);
  };
  flush(first.split(/\s+/).filter(Boolean), line);
  for (const p of paras) {
    out.push(`${indent}%@`);
    line = `${indent}%@  `;
    flush(p.split(/\s+/).filter(Boolean), line);
  }
  return out.join('\n');
}

/** A fresh id for a new note of a kind: `q3`, `c1`, … (one more than the highest of its kind). */
export function nextNoteId(doc: NotesDoc, kind: NoteKind): string {
  const prefix = { question: 'q', note: 'n', highlight: 'h', change: 'c', todo: 't' }[kind];
  // numbered on from the highest id of the kind, as the protocol asks of the AI
  let n = 0;
  for (const t of doc.threads) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(t.id);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `${prefix}${n + 1}`;
}

/** Start of the line that holds an offset. */
function lineStart(text: string, offset: number): number {
  return text.lastIndexOf('\n', offset - 1) + 1;
}

/** Where project-level lines go: after the version line, the includes and the rounds. */
function headPosition(project: Project, doc: NotesDoc): number {
  const file = project.files[0]!;
  const text = file.text;
  if (doc.rounds.length) {
    const last = doc.rounds.reduce((a, b) => (b.span.end > a.span.end ? b : a));
    return last.span.end;
  }
  // after the first line and any include statements
  let pos = text.indexOf('\n');
  if (pos < 0) return text.length;
  const inc = /^\s*include\s+"[^"]*"\s*\.[^\n]*$/;
  let next = pos + 1;
  while (next <= text.length) {
    let end = text.indexOf('\n', next);
    if (end < 0) end = text.length;
    const l = text.slice(next, end);
    if (inc.test(l)) pos = end;
    else if (l.trim() !== '') break;
    next = end + 1;
    if (end >= text.length) break;
  }
  return pos;
}

export interface NewNote {
  kind: NoteKind;
  author: NoteAuthor;
  text: string;
  steps?: string[];
  /** The block it is about; absent for a project-level note. */
  block?: string;
  /** A line inside the block that the note points at (1-based, in the root file). */
  line?: number;
  /** M22: the last line of a range from `line`; an `%@ end #<id>` line then closes it. */
  endLine?: number;
}

/** Inserts a new note: before its block, before a line inside it, or after the project head. */
export function addNoteEdit(
  project: Project,
  doc: NotesDoc,
  note: NewNote,
): TextChange & { id: string; extra?: TextChange } {
  const file = project.files[0]!;
  const text = file.text;
  const id = nextNoteId(doc, note.kind);
  const status = OPEN_BY_DEFAULT.includes(note.kind) ? ', open' : '';
  const steps = note.steps?.length ? ` [${note.steps.join(', ')}]` : '';
  const header = `${note.kind} #${id} (${note.author}${status})${steps}:`;
  const b = note.block ? project.byName.get(note.block) : undefined;
  if (b && b.file === file) {
    if (note.line !== undefined) {
      const at = lineOffset(text, note.line);
      if (at !== undefined && at > b.span.start && at < b.span.end) {
        const indent = /^\s*/.exec(text.slice(at, text.indexOf('\n', at) >>> 0))![0];
        const start = { id, from: at, to: at, insert: `${noteText(header, note.text, indent)}\n` };
        // M22: a range ends with an end line after its last line
        if (note.endLine !== undefined && note.endLine > note.line) {
          const endAt = lineOffset(text, note.endLine + 1);
          const stop = endAt === undefined ? text.length : endAt - 1;
          if (stop < b.span.end)
            return {
              ...start,
              extra: { from: stop, to: stop, insert: `\n${indent}%@ end #${id}` },
            };
        }
        return start;
      }
    }
    const at = lineStart(text, b.span.start);
    return { id, from: at, to: at, insert: `${noteText(header, note.text)}\n` };
  }
  // project-level: after the head, followed by a blank line
  const at = headPosition(project, doc);
  const sketchEnd = doc.sketch.length
    ? doc.sketch.reduce((a, s) => Math.max(a, s.span.end), 0)
    : at;
  const pos = Math.max(at, sketchEnd);
  // a blank line after a note between blocks makes it a project-level note
  const blankAfter = /^\n[ \t]*\n/.test(text.slice(pos));
  return {
    id,
    from: pos,
    to: pos,
    insert: `\n${blankAfter ? '' : '\n'}${noteText(header, note.text)}${blankAfter ? '' : '\n'}`,
  };
}

function lineOffset(text: string, line: number): number | undefined {
  let off = 0;
  for (let l = 1; l < line; l++) {
    const n = text.indexOf('\n', off);
    if (n < 0) return undefined;
    off = n + 1;
  }
  return off;
}

/** Appends a reply after the last line of a thread. */
export function replyEdit(
  project: Project,
  doc: NotesDoc,
  id: string,
  author: NoteAuthor,
  text: string,
): TextChange {
  const t = doc.threads.find((x) => x.id === id);
  if (!t) throw new Error(`no note #${id}`);
  const file = project.files[0]!;
  const end = Math.max(t.span.end, ...t.replies.map((r) => r.span.end));
  const indent = /^\s*/.exec(file.text.slice(lineStart(file.text, t.span.start)))![0];
  return { from: end, to: end, insert: `\n${noteText(`reply #${id} (${author}):`, text, indent)}` };
}

/** Sets a thread's status, rewriting the `(author, status)` of its header. */
export function statusEdit(doc: NotesDoc, id: string, status: NoteStatus): TextChange {
  const t = doc.threads.find((x) => x.id === id);
  if (!t) throw new Error(`no note #${id}`);
  return { from: t.metaSpan.start, to: t.metaSpan.end, insert: `(${t.author}, ${status})` };
}

/** Starts a new round: a `round` line after the last one (or after the head). */
export function roundEdit(
  project: Project,
  doc: NotesDoc,
  author: NoteAuthor,
  text: string,
): TextChange & { round: number } {
  const round = doc.revision + 1;
  const at = headPosition(project, doc);
  const lead = doc.rounds.length ? '\n' : '\n\n';
  return {
    round,
    from: at,
    to: at,
    insert: `${lead}${noteText(`round ${round} (${author}):`, text || 'no summary')}`,
  };
}

/** Writes (or rewrites) the `checked` stamp: every checked block's status and text hash. */
export function stampEdit(
  project: Project,
  doc: NotesDoc,
  statuses: Map<string, string>,
  round = doc.revision,
): TextChange {
  const file = project.files[0]!;
  // every block of the file: its status, or `none` when it has no current result
  const entries = project.blocks
    .filter((b) => b.file === file)
    .map((b) => `${b.name}=${statuses.get(b.name) ?? 'none'}:${blockHash(project, b.name)}`);
  const lines: string[] = [];
  let line = `%@ checked ${round}:`;
  for (const e of entries) {
    if (line.length + 1 + e.length > WIDTH) {
      lines.push(line);
      line = `%@   ${e}`;
    } else line += ` ${e}`;
  }
  lines.push(line);
  const stamp = lines.join('\n');
  if (doc.checked) return { from: doc.checked.span.start, to: doc.checked.span.end, insert: stamp };
  const at = headPosition(project, doc);
  return { from: at, to: at, insert: `\n${stamp}` };
}

// ---------------------------------------------------------------------------
// The hand-off to the AI

/** The rules of the review loop for an AI, as written in the hand-off and the AI reference. */
export const NOTES_PROTOCOL = `You are the AI in a review loop with the human author of a GadgetLab project.
The author proves things on paper; you turn the argument into a checked project, and
you talk with the author through notes in the file. Notes are clingo comments that
start with \`%@\`; no check reads them.

Each round:

1. Read the whole file: the sketch (\`%@ sketch S<n>: ...\`), the rounds, every thread.
   A file with a sketch and no blocks yet asks for the first version: build the
   project from the sketch (AI reference, part 2, "Round 1").
2. Answer every open thread whose last word is the human's: add a reply,
   \`%@ reply #<id> (ai): ...\`. If you made the change asked for, also set the
   thread's status to resolved: \`(human, resolved)\`. Leave a thread open when
   you need the author's decision, and say what you need.
3. Never delete a thread, a reply, a sketch step or a round; never change the
   text of the human's notes. Resolved threads stay as the history.
4. Revise the project: blocks, properties, contracts, tests. Keep every block
   that implements a sketch step marked with \`%@ implements S<n>\` just above it.
5. Raise your own points as new notes with fresh ids (questions \`q\`, changes
   \`c\`, todos \`t\`, notes \`n\`, highlights \`h\`, numbered on from the highest
   id in the file): put a note directly above the block it is about, or inside
   the block just above the line it points at; to point at several lines, close
   the range with \`%@ end #<id>\` after its last line. Use \`highlight\` to point the
   author at a line worth reading, \`question\` for what only the author can
   decide, \`todo\` for work left, \`note\` for anything else.
6. Run \`gadgetlab check <file>.gdg --json\` and fix what fails, or explain in a
   note why it fails (a refuted property can be the point: say so).
7. Add one round line after the last one:
   \`%@ round <revision+1> (ai): <what changed, which threads you answered>\`.
   Leave the \`%@ checked\` stamp exactly as it is: it records what the author
   handed to you, and the author's app compares it with your version to show
   what you changed.
8. Return the whole file.`;

/** The hand-off of one round: instructions, open threads, statuses and the file, as Markdown. */
export function handoffPrompt(
  project: Project,
  doc: NotesDoc,
  statuses: Map<string, string>,
  fileName: string,
  /** Where the AI reference is: the app's `ai-reference.md`. */
  referenceUrl?: string,
  /** M25: the current reports, so that a refuted check comes with its counterexample. */
  reports: ObjectReport[] = [],
): string {
  const file = project.files[0];
  const open = doc.threads.filter((t) => t.status === 'open');
  const waiting = open.filter((t) => nextSpeaker(t) === 'ai');
  const show = (t: NoteThread) => {
    const head = `- **#${t.id}** ${t.kind} by ${t.author}${t.block ? ` on \`${t.block}\`` : ''}${t.anchorLine ? (t.anchorEnd ? ` (lines ${t.anchorLine}-${t.anchorEnd})` : ` (line ${t.anchorLine})`) : ''}${t.steps.length ? ` [${t.steps.join(', ')}]` : ''}: ${t.text.replace(/\n+/g, ' ')}`;
    return [
      head,
      ...t.replies.map((r) => `  - reply by ${r.author}: ${r.text.replace(/\n+/g, ' ')}`),
    ].join('\n');
  };
  const covered = new Set([...doc.implements.values()].flat());
  const lines = [
    `# GadgetLab review, round ${doc.revision + 1}: hand-off to the AI`,
    '',
    NOTES_PROTOCOL,
    '',
    `The project language, its checks and the exact format of the notes are in the GadgetLab AI reference${referenceUrl ? `: ${referenceUrl}` : ''} (part 2, "Review notes"). Read it before your first round.`,
    '',
    '## Threads waiting for you',
    '',
    waiting.length
      ? waiting.map(show).join('\n')
      : 'None: every open thread ends with your own words.',
    '',
  ];
  const others = open.filter((t) => !waiting.includes(t));
  if (others.length)
    lines.push('## Open threads waiting for the author', '', others.map(show).join('\n'), '');
  if (doc.sketch.length) {
    const verdicts = new Map(stepStatuses(doc, statuses, project).map((v) => [v.step, v.verdict]));
    lines.push(
      '## The sketch and what implements it',
      '',
      ...doc.sketch.map((s) => {
        const by = [...doc.implements]
          .filter(([, ss]) => ss.includes(s.step))
          .map(([b]) => `\`${b}\``);
        const verdict =
          statuses.size && covered.has(s.step)
            ? `; ${STEP_VERDICT_TEXT[verdicts.get(s.step)!]}`
            : '';
        return `- ${s.step}: ${s.text.replace(/\n+/g, ' ')} (${covered.has(s.step) ? `implemented by ${by.join(', ')}${verdict}` : 'not implemented yet'})`;
      }),
      '',
    );
  }
  if (statuses.size)
    lines.push(
      "## Statuses of the checks in the author's app",
      '',
      ...[...statuses].map(([n, s]) => `- \`${n}\`: ${s}`),
      '',
    );
  const failing = reports.filter((o) => evidenceLines(o).length);
  if (failing.length)
    lines.push(
      '## Why the failing checks fail',
      '',
      "The evidence from the checks in the author's app: the counterexample of a property, the rows that differ, or the first failing instances of a test.",
      '',
      ...failing.flatMap((o) => [
        `### \`${o.name}\`: ${o.status}`,
        '',
        '```text',
        ...evidenceLines(o),
        '```',
        '',
      ]),
    );
  if (doc.problems.length)
    lines.push(
      '## Malformed note lines (fix them)',
      '',
      ...doc.problems.map(
        (p) => `- line ${file?.position(p.span.start).line ?? '?'}: ${p.message}`,
      ),
      '',
    );
  lines.push(
    `## The project file \`${fileName}\``,
    '',
    '```gdg',
    (file?.text ?? '').trimEnd(),
    '```',
    '',
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Taking a new version (M25)

/** What taking a new version of the project would do: from `gadgetlab take` and the app's Load. */
export interface VersionComparison {
  /** `same`: nothing to take; `older`: the new text has fewer rounds than the current one. */
  verdict: 'newer' | 'same' | 'older' | 'invalid';
  /** Why the verdict is `invalid` or `older`. */
  message?: string;
  /** The revisions (last round numbers) of the current and the new text. */
  current: number;
  next: number;
  /** The rounds the new text adds. */
  rounds: Round[];
  /**
   * History the new text drops, which the protocol forbids: rounds, sketch
   * steps, threads and replies of the current text that it no longer has.
   */
  dropped: string[];
}

/**
 * Compares the current project with a new version of it before the new one
 * replaces it. The new text must be a project (`gadgetlab 1`); a version with
 * a lower revision is `older` (a stale download, or the wrong file); one with
 * the same text is `same`. Everything else is `newer`, with the rounds it
 * adds and the history it drops, for the caller to show.
 */
export function compareVersions(current: Project, next: Project): VersionComparison {
  const a = parseNotes(current);
  const b = parseNotes(next);
  const base = { current: a.revision, next: b.revision, rounds: [], dropped: [] };
  const nextText = next.files[0]?.text ?? '';
  if (!/^\s*gadgetlab\s+\d/.test(nextText))
    return {
      ...base,
      verdict: 'invalid',
      message: 'that is not a GadgetLab project: it must start with the line `gadgetlab 1`',
    };
  if (nextText === (current.files[0]?.text ?? '')) return { ...base, verdict: 'same' };
  if (b.revision < a.revision)
    return {
      ...base,
      verdict: 'older',
      message: `the new version is at round ${b.revision}, older than the current round ${a.revision}`,
    };
  const dropped: string[] = [];
  const rounds = new Set(b.rounds.map((r) => r.n));
  for (const r of a.rounds) if (!rounds.has(r.n)) dropped.push(`round ${r.n}`);
  const steps = new Set(b.sketch.map((s) => s.step));
  for (const s of a.sketch) if (!steps.has(s.step)) dropped.push(`sketch step ${s.step}`);
  const threads = new Map(b.threads.map((t) => [t.id, t]));
  for (const t of a.threads) {
    const u = threads.get(t.id);
    if (!u) dropped.push(`thread #${t.id}`);
    else if (u.replies.length < t.replies.length)
      dropped.push(
        `${t.replies.length - u.replies.length} repl${t.replies.length - u.replies.length === 1 ? 'y' : 'ies'} of #${t.id}`,
      );
  }
  return {
    ...base,
    verdict: 'newer',
    rounds: b.rounds.filter((r) => r.n > a.revision),
    dropped,
  };
}

/**
 * True if a file name is a copy of the project file `<stem>.gdg` as a browser
 * downloads it: `stem.gdg`, `stem(1).gdg` (Firefox), `stem (1).gdg` (Chrome),
 * `stem-1.gdg`. The app saves the hand-off; `gadgetlab take` and a drop on the
 * app take such a copy as the next version of the project.
 */
export function isCopyOf(fileName: string, name: string): boolean {
  const stem = fileName.replace(/^.*[\\/]/, '').replace(/\.gdg$/i, '');
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${esc}(?:\\s?\\(\\d+\\)|[-_]\\d+)?\\.gdg$`, 'i').test(name);
}

// ---------------------------------------------------------------------------
// The status of each sketch step (M25)

/**
 * What the checks say about one step of the sketch, from the blocks that
 * implement it: `missing` (no block), `refuted`, `error` (an error or a
 * blocked check), `unknown`, `not-run` (a block without a current result),
 * `tested` (no counterexample, but at least one block is only tested), or
 * `verified` (every block verified or ok). The worst status of its blocks wins,
 * in that order.
 */
export type StepVerdict =
  'missing' | 'refuted' | 'error' | 'unknown' | 'not-run' | 'tested' | 'verified';

export interface StepStatus {
  step: string;
  verdict: StepVerdict;
  /**
   * The implementing blocks with their statuses (`none` without a current
   * result), and the tests on an implementing reduction (`via` names it).
   */
  blocks: { name: string; status: string; via?: string }[];
  /** Ids of open threads about the step. */
  open: string[];
}

const STEP_RANK: StepVerdict[] = ['refuted', 'error', 'unknown', 'not-run', 'tested', 'verified'];

function blockVerdict(status: string | undefined): StepVerdict {
  switch (status) {
    case 'refuted':
      return 'refuted';
    case 'error':
    case 'blocked':
      return 'error';
    case 'unknown':
      return 'unknown';
    case 'tested':
      return 'tested';
    case 'verified':
    case 'verified-assuming-stubs':
    case 'ok':
      return 'verified';
    default:
      return 'not-run';
  }
}

/**
 * The status of every step of the sketch, from the statuses of current
 * results by block. With the project, a reduction counts by its tests: its own
 * `ok` says only that it is well formed, so the evidence for the steps it
 * implements (its witness maps, its correctness) is the tests on it, which are
 * listed with `via`. A reduction without tests is `not-run`.
 */
export function stepStatuses(
  doc: NotesDoc,
  statuses: Map<string, string>,
  project?: Project,
): StepStatus[] {
  const testsOn = (name: string) =>
    project
      ? project.blocks.filter(
          (b) => b.kind === 'test' && b.reduction.name === name && b.file === project.files[0],
        )
      : [];
  return doc.sketch.map((s) => {
    const blocks: StepStatus['blocks'] = [];
    const ranks: number[] = [];
    for (const [name, steps] of doc.implements) {
      if (!steps.includes(s.step)) continue;
      const status = statuses.get(name) ?? 'none';
      blocks.push({ name, status });
      const isReduction = project?.byName.get(name)?.kind === 'reduction';
      if (!isReduction || (status !== 'ok' && status !== 'none' && status !== 'not-checked'))
        ranks.push(STEP_RANK.indexOf(blockVerdict(status)));
      if (!isReduction) continue;
      const tests = testsOn(name);
      if (!tests.length) ranks.push(STEP_RANK.indexOf('not-run'));
      for (const t of tests) {
        const ts = statuses.get(t.name) ?? 'none';
        blocks.push({ name: t.name, status: ts, via: name });
        ranks.push(STEP_RANK.indexOf(blockVerdict(ts)));
      }
    }
    const open = doc.threads
      .filter((t) => t.steps.includes(s.step) && t.status === 'open')
      .map((t) => t.id);
    const verdict: StepVerdict = blocks.length ? STEP_RANK[Math.min(...ranks)]! : 'missing';
    return { step: s.step, verdict, blocks, open };
  });
}

/** How a step's verdict reads in a sentence. */
export const STEP_VERDICT_TEXT: Record<StepVerdict, string> = {
  missing: 'not implemented yet',
  refuted: 'refuted',
  error: 'has errors',
  unknown: 'unknown',
  'not-run': 'not checked yet',
  tested: 'tested (evidence, not proof)',
  verified: 'verified',
};

// ---------------------------------------------------------------------------
// Note markers in the reduction viewer (M25)

/** A ground fact as `noteMarkers` needs it: its arguments and the statements that produce it. */
export type MarkedFact = Parameters<typeof noteMarkers>[3][number];

/**
 * The marks of open notes on the target side of the reduction viewer. A note
 * that points at lines of a gadget marks, in every placed instance of that
 * gadget, the elements those lines produce: a target element is marked when
 * it belongs directly to an instance of the gadget (`provenance`) and its
 * local name is marked on the gadget's own canvas. A collapsed instance is
 * marked when one of its elements is. Elements inside nested composites are
 * not marked. `factsOf` gives the ground facts of a gadget.
 */
export function targetNoteMarkers(
  project: Project,
  doc: NotesDoc,
  groups: { instance: string; gadget: string; elements: string[] }[],
  provenance: Map<string, Provenance>,
  factsOf: (gadget: string) => MarkedFact[] | undefined,
  collapsed: ReadonlySet<string> = new Set(),
): Map<string, NoteThread[]> {
  const out = new Map<string, NoteThread[]>();
  const local = new Map<string, Map<string, NoteThread[]>>();
  const add = (id: string, ts: NoteThread[]) => {
    const list = out.get(id) ?? [];
    for (const t of ts) if (!list.includes(t)) list.push(t);
    out.set(id, list);
  };
  for (const g of groups) {
    if (project.byName.get(g.gadget)?.kind !== 'gadget') continue;
    let marks = local.get(g.gadget);
    if (!marks) {
      const facts = factsOf(g.gadget);
      marks = facts ? noteMarkers(project, doc, g.gadget, facts) : new Map();
      local.set(g.gadget, marks);
    }
    if (!marks.size) continue;
    for (const e of g.elements) {
      const p = provenance.get(e);
      const ts = p && p.path.length === 1 ? marks.get(p.local) : undefined;
      if (!ts) continue;
      add(collapsed.has(g.instance) ? g.instance : e, ts);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// A review started from a proof sketch (M25)

/**
 * The numbered steps of a proof sketch written as plain text. A line that
 * starts with a number and a stop (`S1:`, `1.`, `2)`, `S2a:`, `3.1:`) starts a step; the
 * lines below it continue it. Text before the first step is the preamble.
 * Without any numbered line, each paragraph is a step, numbered from S1. When
 * the author's numbers repeat, the steps are numbered afresh.
 */
export function sketchSteps(text: string): {
  preamble: string;
  steps: { step: string; text: string }[];
} {
  const START = /^\s*(?:S\s*)?(\d+[0-9A-Za-z.]*?)\.?\s*[.:)]?\s+(\S.*)$/;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const steps: { step: string; text: string }[] = [];
  const pre: string[] = [];
  for (const l of lines) {
    const m = /^\s*(?:S\s*)?\d+[0-9A-Za-z.]*\s*[.:)]/.test(l) ? START.exec(l) : null;
    if (m) steps.push({ step: `S${m[1]}`, text: m[2]!.trim() });
    else if (steps.length) steps.at(-1)!.text += `\n${l.trim()}`;
    else pre.push(l);
  }
  if (!steps.length) {
    const paras = text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    return { preamble: '', steps: paras.map((p, k) => ({ step: `S${k + 1}`, text: p })) };
  }
  // a paragraph break inside a step stays one; trailing blank lines go
  for (const s of steps) s.text = s.text.replace(/\n(\s*\n)+/g, '\n\n').trim();
  const ids = steps.map((s) => s.step);
  if (new Set(ids).size !== ids.length || ids.some((id) => !STEP.test(id)))
    steps.forEach((s, k) => (s.step = `S${k + 1}`));
  return { preamble: pre.join('\n').trim(), steps };
}

/**
 * A new project from a proof sketch: the version line, the preamble as a
 * project-level note, and the sketch as `%@ sketch` lines. No round line: the
 * author's first hand-off adds round 1, and the AI builds the project in
 * round 2, as from a sketch handed over without a file.
 */
export function sketchProject(text: string): string {
  const { preamble, steps } = sketchSteps(text);
  const out = ['gadgetlab 1', ''];
  if (preamble) out.push(noteText('note #n1 (human):', preamble), '');
  // a step's own line breaks join; its paragraphs stay apart
  for (const s of steps)
    out.push(
      noteText(
        `sketch ${s.step}:`,
        s.text
          .split(/\n\n/)
          .map((p) => p.replace(/\n/g, ' '))
          .join('\n\n'),
      ),
    );
  out.push('');
  return out.join('\n');
}
