// The workbench store (zustand). It holds the project text, the parsed
// project, tabs and the active object, the scheduler's snapshot, the console
// log and the settings, and runs the live loop of spec §8:
//
//   edit → 300 ms pause → parse and lint → scheduler.update (fingerprints,
//   Stale marking, cache lookups) → the active tab's checks run as
//   interactive jobs within the automatic-check budget.
//
// All semantics come from core; this file only wires them to the UI.
import { create } from 'zustand';
import {
  activeChecks,
  CheckScheduler,
  DEFAULT_LIMITS,
  loadProject,
  parseProject,
  PRIORITY_RANK,
  statusLabel,
  type Limits,
  type Project,
  type SchedulerSnapshot,
} from '@gadgetlab/core';
import type { AspEngine } from '@gadgetlab/engine';
import { getPool } from '../engine';
import { setFragmentKey } from '../fragment';
import { LIBRARY } from './examples';
import {
  getHandle,
  getLastProjectId,
  IdbResultCache,
  loadStoredProject,
  newProjectId,
  saveProject,
  setHandle,
  setLastProjectId,
} from './persist';

export interface Tab {
  name: string;
  /** Opened from the tree or a tab click; a cursor-opened (preview) tab is replaced by the next one. */
  pinned: boolean;
}

export interface LogEntry {
  t: number;
  level: 'info' | 'error';
  text: string;
}

/** What the editor component offers to the rest of the UI. */
export interface EditorBridge {
  /** Replaces the whole document and resets the undo history (a newly opened project). */
  load(text: string): void;
  /** Inserts text as an ordinary, undoable edit. */
  insert(offset: number, text: string): void;
  /**
   * Applies changes as one undoable edit that is its own step in the history
   * (a canvas or fact-table edit). The cursor does not move.
   */
  apply(changes: { from: number; to: number; insert: string }[]): void;
  /** Marks ranges of the text (the facts of the canvas selection); an empty list clears them. */
  mark(ranges: { from: number; to: number }[]): void;
  /** Moves the cursor to an offset (and selects up to `to`), scrolling it into view. */
  reveal(from: number, to?: number): void;
  undo(): void;
  redo(): void;
  focus(): void;
}

export interface WorkbenchState {
  screen: 'loading' | 'start' | 'workbench';
  id: string | null;
  fileName: string;
  text: string;
  project: Project;
  tabs: Tab[];
  active: string | null;
  snap: SchedulerSnapshot;
  log: LogEntry[];
  limits: Limits;
  /** The open help page, such as `guide/lint` or `ai`; null when help is closed. */
  help: string | null;
  helpAnchor: string | null;
  settingsOpen: boolean;
  /** Text differs from the last save to a file. */
  unsaved: boolean;
  message: string | null;
}

const EMPTY_SNAP: SchedulerSnapshot = { version: 0, objects: [], jobs: [], diagnostics: [] };
export const BLANK_PROJECT = 'gadgetlab 1\n\n';
const LIMITS_KEY = 'gadgetlab.limits';

function storedLimits(): Limits {
  try {
    const raw = localStorage.getItem(LIMITS_KEY);
    if (raw) return { ...DEFAULT_LIMITS, ...(JSON.parse(raw) as Partial<Limits>) };
  } catch {
    // no storage: defaults
  }
  return { ...DEFAULT_LIMITS };
}

export const useWb = create<WorkbenchState>(() => ({
  screen: 'loading',
  id: null,
  fileName: 'project.gdg',
  text: '',
  project: parseProject(BLANK_PROJECT),
  tabs: [],
  active: null,
  snap: EMPTY_SNAP,
  log: [],
  limits: storedLimits(),
  help: null,
  helpAnchor: null,
  settingsOpen: false,
  unsaved: false,
  message: null,
}));

const get = useWb.getState;
const set = useWb.setState;

let editor: EditorBridge | null = null;
export function setEditorBridge(b: EditorBridge | null): void {
  editor = b;
}
export function getEditorBridge(): EditorBridge | null {
  return editor;
}

// ---------------------------------------------------------------------------
// The scheduler, on the app's engine pool

const cache = new IdbResultCache();
let scheduler: CheckScheduler | undefined;
const jobsSeen = new Map<number, { name: string; startedAt?: number }>();

export function engineFor(priority: keyof typeof PRIORITY_RANK): AspEngine {
  const pool = getPool();
  return {
    version: pool.version,
    solve: (req, signal) =>
      pool
        .submit(req, { ...(signal ? { signal } : {}), priority: PRIORITY_RANK[priority] })
        .then((t) => t.result),
  };
}

export function getScheduler(): CheckScheduler {
  if (!scheduler) {
    const pool = getPool();
    void pool.init();
    scheduler = new CheckScheduler({
      engine: engineFor,
      cache,
      limits: get().limits,
      concurrency: pool.size,
      onChange: onSchedulerChange,
    });
  }
  return scheduler;
}

let snapQueued = false;
function onSchedulerChange(): void {
  // coalesce bursts of changes into one render
  if (snapQueued) return;
  snapQueued = true;
  queueMicrotask(() => {
    snapQueued = false;
    const snap = getScheduler().snapshot();
    const live = new Set(snap.jobs.map((j) => j.id));
    for (const j of snap.jobs) if (!jobsSeen.has(j.id)) jobsSeen.set(j.id, { name: j.name });
    for (const j of snap.jobs)
      if (j.startedAt !== undefined) jobsSeen.get(j.id)!.startedAt = j.startedAt;
    const entries: LogEntry[] = [];
    for (const [id, j] of jobsSeen) {
      if (live.has(id)) continue;
      jobsSeen.delete(id);
      const o = snap.objects.find((x) => x.name === j.name);
      if (!o || j.startedAt === undefined) continue;
      const ms =
        o.current && o.report?.timeMs !== undefined ? ` in ${o.report.timeMs.toFixed(0)} ms` : '';
      const why =
        !o.current && o.note
          ? ` (${o.note})`
          : o.report?.message && o.current
            ? ` (${o.report.message})`
            : '';
      entries.push({
        t: Date.now(),
        level: o.status === 'error' ? 'error' : 'info',
        text: `${j.name}: ${statusLabel(o.status)}${ms}${why}`,
      });
    }
    set((s) => ({ snap, log: entries.length ? [...s.log, ...entries].slice(-300) : s.log }));
  });
}

export function log(text: string, level: LogEntry['level'] = 'info'): void {
  set((s) => ({ log: [...s.log, { t: Date.now(), level, text }].slice(-300) }));
}

// ---------------------------------------------------------------------------
// Parsing, with includes

const includeCache = new Map<string, Promise<string>>();

async function fetchInclude(url: string): Promise<string> {
  let p = includeCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    includeCache.set(url, p);
    p.catch(() => includeCache.delete(url));
  }
  return p;
}

/**
 * Parses the root text. https includes are fetched, and a relative include
 * of a library file bundled with the examples is taken from the bundle; other
 * relative includes cannot be resolved yet.
 */
export async function parseText(text: string, fileName: string): Promise<Project> {
  if (!/^\s*include\b/m.test(text)) return parseProject(text, fileName);
  return loadProject(fileName, async (path) => {
    if (path === fileName) return text;
    if (/^https:\/\//i.test(path)) return fetchInclude(path);
    const bundled = LIBRARY.get(path.replace(/^\.\//, ''));
    if (bundled !== undefined) return bundled;
    throw new Error(
      'a relative include cannot be resolved here: the app has no folder to resolve it against',
    );
  });
}

// ---------------------------------------------------------------------------
// The live loop

let parseTimer: ReturnType<typeof setTimeout> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let parseSeq = 0;
export const EDIT_DEBOUNCE_MS = 300;

/** Called by the editor on every change of the text. */
export function setText(text: string): void {
  if (text === get().text) return;
  set({ text, unsaved: true });
  clearTimeout(parseTimer);
  parseTimer = setTimeout(() => void reparse(), EDIT_DEBOUNCE_MS);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void autosave(), 400);
}

async function reparse(): Promise<void> {
  const seq = ++parseSeq;
  const { text, fileName } = get();
  const project = await parseText(text, fileName);
  if (seq !== parseSeq) return;
  set({ project });
  await getScheduler().update(project);
  if (seq !== parseSeq) return;
  autoRun();
}

/** Parses the current text now, without waiting for the pause after an edit (canvas edits). */
export function reparseNow(): Promise<void> {
  clearTimeout(parseTimer);
  return reparse();
}

/** Runs the active tab's checks as interactive jobs (spec §8, "Live checking"). */
function autoRun(): void {
  const { active, project } = get();
  if (active) void getScheduler().run(activeChecks(project, active), 'interactive');
}

async function autosave(): Promise<void> {
  const { id, fileName, text } = get();
  if (!id) return;
  await saveProject({ id, name: fileName, text, updatedAt: Date.now() });
}

// ---------------------------------------------------------------------------
// Projects

/** Opens a project text in the workbench, as a new stored project unless an id is given. */
export async function openProject(
  text: string,
  fileName: string,
  opts: { id?: string; handle?: FileSystemFileHandle; unsaved?: boolean } = {},
): Promise<void> {
  const id = opts.id ?? newProjectId();
  clearTimeout(parseTimer);
  clearTimeout(saveTimer);
  set({
    screen: 'workbench',
    id,
    fileName,
    text,
    tabs: [],
    active: null,
    unsaved: opts.unsaved ?? false,
    message: null,
  });
  editor?.load(text);
  if (opts.handle) await setHandle(id, opts.handle);
  await saveProject({ id, name: fileName, text, updatedAt: Date.now() });
  await setLastProjectId(id);
  await reparse();
}

/** On start-up: reopen the project that was open last, or show the start screen. */
export async function restoreSession(): Promise<void> {
  const id = await getLastProjectId();
  const stored = id ? await loadStoredProject(id) : undefined;
  if (stored) {
    await openProject(stored.text, stored.name, { id: stored.id, unsaved: false });
    log(`Restored ${stored.name} from the browser's storage`);
  } else set({ screen: 'start' });
}

export function showStart(): void {
  set({ screen: 'start' });
}

type PickerWindow = Window & {
  showOpenFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle>;
};
const GDG_TYPES = [{ description: 'GadgetLab project', accept: { 'text/plain': ['.gdg'] } }];

/** Opens a `.gdg` file: with the File System Access API when available, else a file input. */
export async function openFile(): Promise<void> {
  const w = window as PickerWindow;
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: GDG_TYPES });
      if (!handle) return;
      const file = await handle.getFile();
      await openProject(await file.text(), file.name, { handle });
    } catch (e) {
      if ((e as Error).name !== 'AbortError')
        log(`Could not open the file: ${(e as Error).message}`, 'error');
    }
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.gdg,text/plain';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (file) await openProject(await file.text(), file.name);
  };
  input.click();
}

/** Opens a dropped or chosen File object. */
export async function openFileObject(file: File): Promise<void> {
  await openProject(await file.text(), file.name);
}

/** Saves to the opened file where possible; otherwise asks for a file or downloads. */
export async function saveFile(): Promise<void> {
  const { id, text, fileName } = get();
  if (!id) return;
  const w = window as PickerWindow;
  try {
    let handle = await getHandle(id);
    if (handle) {
      const h = handle as FileSystemFileHandle & {
        requestPermission?: (o: unknown) => Promise<string>;
      };
      if (h.requestPermission && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted')
        handle = undefined;
    }
    if (!handle && w.showSaveFilePicker) {
      handle = await w.showSaveFilePicker({ suggestedName: fileName, types: GDG_TYPES });
      await setHandle(id, handle);
    }
    if (handle) {
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      set({ unsaved: false, fileName: handle.name });
      log(`Saved ${handle.name}`);
      return;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    log(`Could not write the file (${(e as Error).message}); downloading instead`, 'error');
  }
  download(fileName, text);
  set({ unsaved: false });
  log(`Downloaded ${fileName}`);
}

export function download(name: string, text: string, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Tabs and the active object

/** Opens (or selects) an object's tab, and runs its checks. */
export function openTab(name: string, pinned = true): void {
  set((s) => {
    const existing = s.tabs.find((t) => t.name === name);
    let tabs: Tab[];
    if (existing)
      tabs = s.tabs.map((t) => (t.name === name ? { ...t, pinned: t.pinned || pinned } : t));
    else if (!pinned) tabs = [...s.tabs.filter((t) => t.pinned), { name, pinned }];
    else tabs = [...s.tabs.filter((t) => t.pinned || t.name !== name), { name, pinned }];
    return { tabs, active: name };
  });
  autoRun();
}

export function closeTab(name: string): void {
  set((s) => {
    const k = s.tabs.findIndex((t) => t.name === name);
    const tabs = s.tabs.filter((t) => t.name !== name);
    const active =
      s.active === name ? (tabs[Math.min(k, tabs.length - 1)]?.name ?? null) : s.active;
    return { tabs, active };
  });
  autoRun();
}

/** Moves the editor to a block's text. */
export function revealBlock(name: string): void {
  const b = get().project.byName.get(name);
  if (b && b.file.name === get().fileName) editor?.reveal(b.nameSpan.start, b.nameSpan.end);
}

// ---------------------------------------------------------------------------
// Explicit runs, cancellation, settings, help

export function runChecks(names: string[]): void {
  void getScheduler().run(names, 'explicit');
}

export function runAll(): void {
  log('Running all checks');
  void getScheduler().runAll('explicit');
}

export function cancelJob(id: number): void {
  getScheduler().cancel(id);
}

export function cancelAll(): void {
  getScheduler().cancelAll();
}

export async function setLimits(limits: Limits): Promise<void> {
  set({ limits });
  try {
    localStorage.setItem(LIMITS_KEY, JSON.stringify(limits));
  } catch {
    // not persisted
  }
  await getScheduler().setLimits(limits);
  autoRun();
}

export function openHelp(page = 'guide/getting-started', anchor: string | null = null): void {
  set({ help: page, helpAnchor: anchor });
  setFragmentKey('help', page);
}

export function closeHelp(): void {
  set({ help: null, helpAnchor: null });
  setFragmentKey('help', undefined);
}

export function setSettingsOpen(open: boolean): void {
  set({ settingsOpen: open });
}

// A small hook for browser tests and for scripting from the console: the
// project text as the app holds it.
(globalThis as { gadgetlab?: unknown }).gadgetlab = { text: () => get().text };
