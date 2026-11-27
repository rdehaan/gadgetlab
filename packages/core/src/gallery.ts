// The example gallery and its guided tours (spec §8, "First-run experience").
// `examples/gallery.json` lists the gallery examples; each has a tour, a list
// of steps. Whether a step is done is decided here, from the check results,
// so that the app holds no semantics of its own.
import type { TextChange } from './edits';
import type { Project } from './model';
import type { ObjectStatus } from './status';

export class GalleryError extends Error {}

/** The parts of the workbench a tour step can point at. */
export const TOUR_ANCHORS = [
  'tree',
  'canvas',
  'editor',
  'results',
  'console',
  'run-all',
  'share',
  'help',
] as const;
export type TourAnchor = (typeof TOUR_ANCHORS)[number];

const STATUSES: readonly ObjectStatus[] = [
  'verified',
  'verified-assuming-stubs',
  'refuted',
  'tested',
  'stale',
  'unknown',
  'ok',
  'error',
  'blocked',
  'not-checked',
];

/** When a tour step counts as done. All the parts given must hold. */
export interface TourCondition {
  /** These objects have these statuses, with results that are up to date. */
  status?: Record<string, ObjectStatus>;
  /** These gadgets have relations with this many rows. */
  rows?: Record<string, number>;
  /** These gadgets have relations with another number of rows than this. */
  rowsNot?: Record<string, number>;
}

export interface TourStep {
  title: string;
  /** One short paragraph; `code` in backquotes. */
  text: string;
  /** The block to open when the step starts. */
  open?: string;
  /** The part of the workbench to point at. */
  anchor?: TourAnchor;
  /** Absent: the reader moves on when ready. */
  done?: TourCondition;
  /**
   * An edit that carries out the step: `find` occurs exactly once in the
   * project text and is replaced by `replace`. The app offers it as a button,
   * so that every step also has a keyboard path.
   */
  edit?: { find: string; replace: string };
}

export interface GalleryEntry {
  /** The file name in `examples/`, such as `sat3_to_col3.gdg`. */
  file: string;
  title: string;
  /** One or two sentences for the card on the start screen. */
  blurb: string;
  /** What the example exercises, as short tags. */
  features: string[];
  /** The guided tour; empty for an example to play with. */
  tour: TourStep[];
}

function fail(where: string, message: string): never {
  throw new GalleryError(`gallery: ${where}: ${message}`);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.trim() === '') fail(where, 'expected a non-empty string');
  return v;
}

function only(v: Record<string, unknown>, keys: string[], where: string) {
  for (const k of Object.keys(v)) {
    if (!keys.includes(k)) fail(where, `unknown key \`${k}\` (allowed: ${keys.join(', ')})`);
  }
}

function counts(v: unknown, where: string): Record<string, number> {
  if (!isRecord(v)) fail(where, 'expected an object of block names and row counts');
  for (const [k, n] of Object.entries(v)) {
    if (!Number.isInteger(n) || (n as number) < 0) fail(`${where}.${k}`, 'expected a row count');
  }
  return v as Record<string, number>;
}

function condition(v: unknown, where: string): TourCondition {
  if (!isRecord(v)) fail(where, 'expected an object');
  only(v, ['status', 'rows', 'rowsNot'], where);
  const out: TourCondition = {};
  if (v.status !== undefined) {
    if (!isRecord(v.status))
      fail(`${where}.status`, 'expected an object of block names and statuses');
    for (const [k, s] of Object.entries(v.status)) {
      if (!STATUSES.includes(s as ObjectStatus)) {
        fail(`${where}.status.${k}`, `unknown status \`${String(s)}\``);
      }
    }
    out.status = v.status as Record<string, ObjectStatus>;
  }
  if (v.rows !== undefined) out.rows = counts(v.rows, `${where}.rows`);
  if (v.rowsNot !== undefined) out.rowsNot = counts(v.rowsNot, `${where}.rowsNot`);
  if (Object.keys(out).length === 0) fail(where, 'an empty condition; leave `done` out instead');
  return out;
}

function step(v: unknown, where: string): TourStep {
  if (!isRecord(v)) fail(where, 'expected an object');
  only(v, ['title', 'text', 'open', 'anchor', 'done', 'edit'], where);
  const out: TourStep = {
    title: str(v.title, `${where}.title`),
    text: str(v.text, `${where}.text`),
  };
  if (v.open !== undefined) out.open = str(v.open, `${where}.open`);
  if (v.anchor !== undefined) {
    if (!TOUR_ANCHORS.includes(v.anchor as TourAnchor)) {
      fail(`${where}.anchor`, `unknown anchor (allowed: ${TOUR_ANCHORS.join(', ')})`);
    }
    out.anchor = v.anchor as TourAnchor;
  }
  if (v.done !== undefined) out.done = condition(v.done, `${where}.done`);
  if (v.edit !== undefined) {
    if (!isRecord(v.edit)) fail(`${where}.edit`, 'expected an object');
    only(v.edit, ['find', 'replace'], `${where}.edit`);
    if (typeof v.edit.replace !== 'string') fail(`${where}.edit.replace`, 'expected a string');
    out.edit = { find: str(v.edit.find, `${where}.edit.find`), replace: v.edit.replace };
  }
  return out;
}

/** Reads and validates the content of `examples/gallery.json`. */
export function parseGallery(json: unknown): GalleryEntry[] {
  if (!Array.isArray(json)) fail('top level', 'expected a list of examples');
  const seen = new Set<string>();
  return json.map((v, i) => {
    const where = `entry ${i + 1}`;
    if (!isRecord(v)) fail(where, 'expected an object');
    only(v, ['file', 'title', 'blurb', 'features', 'tour'], where);
    const file = str(v.file, `${where}.file`);
    if (!/^[a-z][A-Za-z0-9_]*\.gdg$/.test(file)) fail(`${where}.file`, 'expected `<name>.gdg`');
    if (seen.has(file)) fail(`${where}.file`, `\`${file}\` is listed twice`);
    seen.add(file);
    if (!Array.isArray(v.features)) fail(`${where}.features`, 'expected a list of strings');
    // an example without a tour is one to play with; the start screen offers only Open
    const tour = v.tour ?? [];
    if (!Array.isArray(tour)) fail(`${where}.tour`, 'expected a list of steps');
    return {
      file,
      title: str(v.title, `${where}.title`),
      blurb: str(v.blurb, `${where}.blurb`),
      features: v.features.map((f, k) => str(f, `${where}.features[${k}]`)),
      tour: tour.map((s, k) => step(s, `${file}, step ${k + 1}`)),
    };
  });
}

/** The names of the blocks a tour refers to that the project does not have. */
export function tourUnknownBlocks(tour: TourStep[], project: Project): string[] {
  const names = new Set<string>();
  for (const s of tour) {
    if (s.open) names.add(s.open);
    for (const part of [s.done?.status, s.done?.rows, s.done?.rowsNot]) {
      for (const k of Object.keys(part ?? {})) names.add(k);
    }
  }
  return [...names].filter((n) => !project.byName.has(n));
}

/**
 * What a step condition is checked against: an object of a check report, or
 * of the scheduler's snapshot with its report's relation.
 */
export interface TourObject {
  name: string;
  status: ObjectStatus;
  relation?: { rows: readonly unknown[] };
  /** False if the result is from before the last edit. */
  current?: boolean;
}

/** True if the step's condition holds. A step without a condition is never "done" by itself. */
export function tourStepDone(s: TourStep, objects: readonly TourObject[]): boolean {
  if (!s.done) return false;
  const find = (name: string) => objects.find((o) => o.name === name);
  const rowsOf = (name: string) => {
    const o = find(name);
    return o && o.current !== false ? o.relation?.rows.length : undefined;
  };
  for (const [name, status] of Object.entries(s.done.status ?? {})) {
    const o = find(name);
    if (!o || o.current === false || o.status !== status) return false;
  }
  for (const [name, n] of Object.entries(s.done.rows ?? {})) {
    if (rowsOf(name) !== n) return false;
  }
  for (const [name, n] of Object.entries(s.done.rowsNot ?? {})) {
    const rows = rowsOf(name);
    if (rows === undefined || rows === n) return false;
  }
  return true;
}

/** The text change of a step's edit, or the reason why it does not apply to this text. */
export function tourEdit(s: TourStep, text: string): TextChange | { error: string } {
  if (!s.edit) return { error: 'this step has no edit' };
  const at = text.indexOf(s.edit.find);
  if (at < 0) {
    return { error: 'the text this step changes is no longer there (the project was edited)' };
  }
  if (text.indexOf(s.edit.find, at + 1) >= 0) {
    return { error: 'the text this step changes occurs more than once' };
  }
  return { from: at, to: at + s.edit.find.length, insert: s.edit.replace };
}
