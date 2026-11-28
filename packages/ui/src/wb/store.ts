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
  decodeShare,
  DEFAULT_LIMITS,
  loadProject,
  parseProject,
  PRIORITY_RANK,
  statusLabel,
  tourEdit,
  type GalleryEntry,
  type Limits,
  type Project,
  type SchedulerSnapshot,
} from '@gadgetlab/core';
import type { AspEngine } from '@gadgetlab/engine';
import { getPool } from '../engine';
import { readFragment, setFragmentKey } from '../fragment';
import { GALLERY } from './examples';
import {
  fetchable,
  forgetInclude,
  loadInclude,
  refreshInclude,
  type IncludeContext,
  type IncludeInfo,
} from './includes';
import {
  type StoredProject,
  getFolder,
  getHandle,
  getLastProjectId,
  IdbResultCache,
  loadStoredProject,
  newProjectId,
  saveProject,
  setFolder,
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
  /** The cursor's offset. */
  cursor(): number;
  /** The main selection (M22). */
  selection(): { from: number; to: number };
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
  /** The URL the project was loaded from (`?src=`); relative includes resolve against it. */
  origin: string | null;
  /** The name of the folder chosen for relative includes, if any. */
  folderName: string | null;
  /** The included files of the last parse, and where each came from. */
  includes: IncludeInfo[];
  /** The open dialog, besides Help and Settings. */
  dialog: 'share' | 'transfer' | 'problem' | 'library' | 'handoff' | 'sketch' | null;
  /** The right-hand panel: the results of the active block, or the review notes (M19). */
  side: 'results' | 'notes';
  /** M22: a thread to show in the Notes tab (from a canvas marker), with a counter to re-trigger. */
  noteFocus: { id: string; seq: number } | null;
  /** The running guided tour: the gallery entry and the current step. */
  tour: { entry: GalleryEntry; step: number } | null;
  /** Why a link could not be opened; shown on the start screen. */
  startMessage: string | null;
  /** The console's tab, and whether its body is shown or only its tab strip. */
  consoleTab: ConsoleTab;
  consoleOpen: boolean;
}

export type ConsoleTab = 'problems' | 'log' | 'jobs';
const CONSOLE_KEY = 'gadgetlab.console';

function storedConsoleOpen(): boolean {
  try {
    return localStorage.getItem(CONSOLE_KEY) !== 'closed';
  } catch {
    return true;
  }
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
  origin: null,
  folderName: null,
  includes: [],
  dialog: null,
  side: 'results',
  noteFocus: null,
  tour: null,
  consoleTab: 'problems',
  consoleOpen: storedConsoleOpen(),
  startMessage: null,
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

let includeCtx: IncludeContext = {};

/**
 * Parses the root text and loads its includes (see includes.ts). The files
 * loaded are recorded in the store for the "Included files" list.
 */
export async function parseText(text: string, fileName: string): Promise<Project> {
  if (!/^\s*include\b/m.test(text)) {
    if (get().includes.length) set({ includes: [] });
    return parseProject(text, fileName);
  }
  const seen: IncludeInfo[] = [];
  const project = await loadProject(fileName, async (path) =>
    path === fileName ? text : loadInclude(path, includeCtx, seen),
  );
  set({ includes: seen });
  return project;
}

/** Fetches an included file again, and checks the project against the new text. */
export async function refreshIncludedFile(url: string): Promise<void> {
  try {
    await refreshInclude(url);
    log(`Fetched ${url} again`);
  } catch (e) {
    log(`Could not refresh ${url}: ${(e as Error).message}; the cached copy is kept`, 'error');
  }
  await reparseNow();
}

/** Asks for the folder that relative includes resolve against. */
export async function chooseIncludeFolder(): Promise<void> {
  const pick = (window as PickerWindow).showDirectoryPicker;
  const id = get().id;
  if (!pick || !id) return;
  try {
    const folder = await pick.call(window);
    includeCtx = { ...includeCtx, folder };
    set({ folderName: folder.name });
    await setFolder(id, folder);
    await reparseNow();
  } catch (e) {
    if ((e as Error).name !== 'AbortError')
      log(`Could not open the folder: ${(e as Error).message}`, 'error');
  }
}

export function canChooseFolder(): boolean {
  return typeof (window as PickerWindow).showDirectoryPicker === 'function';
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
  const { id, fileName, text, origin } = get();
  if (!id) return;
  await saveProject({
    id,
    name: fileName,
    text,
    updatedAt: Date.now(),
    ...(origin ? { origin } : {}),
  });
}

// ---------------------------------------------------------------------------
// Projects

/** Opens a project text in the workbench, as a new stored project unless an id is given. */
export async function openProject(
  text: string,
  fileName: string,
  opts: {
    id?: string;
    handle?: FileSystemFileHandle;
    unsaved?: boolean;
    /** The URL the text was loaded from. */
    origin?: string;
  } = {},
): Promise<void> {
  const id = opts.id ?? newProjectId();
  clearTimeout(parseTimer);
  clearTimeout(saveTimer);
  // a folder chosen earlier for this project; the browser may ask again for permission
  const folder = opts.id ? await getFolder(id) : undefined;
  includeCtx = { origin: opts.origin, folder };
  set({
    screen: 'workbench',
    id,
    fileName,
    text,
    tabs: [],
    active: null,
    unsaved: opts.unsaved ?? false,
    message: null,
    origin: opts.origin ?? null,
    folderName: folder?.name ?? null,
    includes: [],
    dialog: null,
    tour: null,
    startMessage: null,
  });
  editor?.load(text);
  if (opts.handle) await setHandle(id, opts.handle);
  await saveProject({
    id,
    name: fileName,
    text,
    updatedAt: Date.now(),
    ...(opts.origin ? { origin: opts.origin } : {}),
  });
  await setLastProjectId(id);
  await reparse();
}

/** On start-up: reopen the project that was open last, or show the start screen. */
export async function restoreSession(): Promise<void> {
  const id = await getLastProjectId();
  const stored = id ? await loadStoredProject(id) : undefined;
  if (stored) {
    await openStored(stored);
    log(`Restored ${stored.name} from the browser's storage`);
  } else set({ screen: 'start' });
}

/** Opens a project from the browser's storage. */
export function openStored(p: StoredProject): Promise<void> {
  return openProject(p.text, p.name, {
    id: p.id,
    unsaved: false,
    ...(p.origin ? { origin: p.origin } : {}),
  });
}

/** The file name at the end of a URL. */
function baseName(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  return /\.gdg$/i.test(name) ? name : `${name || 'project'}.gdg`;
}

/**
 * Opens what the page's address names (spec §10, "Sharing"): `#p=<data>` is a
 * project embedded in the link, and `?src=<url>` is a hosted file. Both are
 * then taken out of the address, so that a reload restores the project from
 * the browser's storage with the edits made since. Returns false if the
 * address names no project.
 */
export async function openFromAddress(): Promise<boolean> {
  const data = readFragment().get('p');
  const src = new URLSearchParams(location.search).get('src');
  if (data === undefined && src === null) return false;
  const tour = readFragment().has('tour');
  try {
    if (data !== undefined) {
      const text = await decodeShare(data);
      await openProject(text, 'shared.gdg', { unsaved: true });
      log('Opened the project of a share link');
    } else {
      const url = new URL(src!, location.href).href;
      if (!fetchable(url)) throw new Error(`\`${src}\` is not an https URL`);
      // always the current file: a link names a file, not a cached copy of it
      await forgetInclude(url);
      const r = await fetch(url, { cache: 'no-cache' }).catch(() => undefined);
      if (!r) throw new Error(`\`${url}\` could not be fetched`);
      if (!r.ok) throw new Error(`\`${url}\` could not be loaded (HTTP ${r.status})`);
      const text = await r.text();
      // a server that answers every path with its start page
      if (
        /text\/html/i.test(r.headers.get('content-type') ?? '') ||
        /^\s*<!doctype html/i.test(text)
      )
        throw new Error(`\`${url}\` is not a project file (the server sent a web page)`);
      await openProject(text, baseName(url), { origin: url });
      log(`Opened ${url}`);
    }
    if (tour) startTour(get().fileName);
  } catch (e) {
    set({
      screen: 'start',
      startMessage: `This link could not be opened: ${(e as Error).message}.`,
    });
  }
  setFragmentKey('p', undefined);
  setFragmentKey('tour', undefined);
  if (src !== null) {
    const q = new URLSearchParams(location.search);
    q.delete('src');
    const query = q.toString();
    history.replaceState(null, '', location.pathname + (query ? `?${query}` : '') + location.hash);
  }
  return true;
}

/** The link that opens a gallery example, and its tour if asked. */
export function exampleLink(file: string, tour = false): string {
  const base = new URL('./', location.href);
  return `${base.origin}${base.pathname}?src=examples/${encodeURIComponent(file)}${tour ? '#tour' : ''}`;
}

// ---------------------------------------------------------------------------
// Guided tours (spec §8, "First-run experience")

/** Starts the tour of a gallery example; the project must be that example. */
export function startTour(file: string): void {
  const entry = GALLERY.find((g) => g.file === file);
  // an example without a tour simply opens
  if (!entry || entry.tour.length === 0) return;
  set({ tour: { entry, step: 0 } });
  enterStep();
}

function enterStep(): void {
  const tour = get().tour;
  const open = tour?.entry.tour[tour.step]?.open;
  if (open && get().project.byName.has(open)) {
    openTab(open, true);
    revealBlock(open);
  }
}

export function tourGo(step: number): void {
  const tour = get().tour;
  if (!tour) return;
  if (step < 0 || step >= tour.entry.tour.length) return void set({ tour: null });
  set({ tour: { ...tour, step } });
  enterStep();
}

export function endTour(): void {
  set({ tour: null });
}

/** Carries out the current step's edit, as one undoable change. Returns an error text, if any. */
export async function tourDoEdit(): Promise<string | null> {
  const tour = get().tour;
  const step = tour?.entry.tour[tour.step];
  if (!step || !editor) return null;
  const change = tourEdit(step, get().text);
  if ('error' in change) return change.error;
  editor.apply([change]);
  await reparseNow();
  return null;
}

export function setSide(side: WorkbenchState['side']): void {
  set({ side });
}

/** Opens the Notes tab on one thread (M22). */
export function focusNote(id: string): void {
  set((s) => ({ side: 'notes', noteFocus: { id, seq: (s.noteFocus?.seq ?? 0) + 1 } }));
}

export function setDialog(dialog: WorkbenchState['dialog']): void {
  set({ dialog });
}

export function showStart(): void {
  set({ screen: 'start' });
}

/** Leave the start screen for the project that is still open behind it. */
export function backToWorkbench(): void {
  if (useWb.getState().id !== null) set({ screen: 'workbench' });
}

type PickerWindow = Window & {
  showOpenFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (o?: unknown) => Promise<FileSystemDirectoryHandle>;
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
  chooseFile((file) => void openFileObject(file));
}

/** Asks for a `.gdg` file with the browser's file input, which every browser has. */
export function chooseFile(onFile: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.gdg,text/plain';
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  };
  input.click();
}

/** Opens a dropped or chosen File object. */
export async function openFileObject(file: File): Promise<void> {
  await openProject(await file.text(), file.name);
}

/**
 * Saves to the opened file where possible; otherwise asks for a file or
 * downloads. Says what it did (M25: the hand-off tells the author where the
 * file went).
 */
export async function saveFile(): Promise<'saved' | 'downloaded' | 'cancelled'> {
  const { id, text, fileName } = get();
  if (!id) return 'cancelled';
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
      return 'saved';
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'cancelled';
    log(`Could not write the file (${(e as Error).message}); downloading instead`, 'error');
  }
  download(fileName, text);
  set({ unsaved: false });
  log(`Downloaded ${fileName}`);
  return 'downloaded';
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

/** Show the console's body or only its tab strip; the choice outlives a reload. */
export function setConsoleOpen(open: boolean): void {
  set({ consoleOpen: open });
  try {
    localStorage.setItem(CONSOLE_KEY, open ? 'open' : 'closed');
  } catch {
    // not persisted
  }
}

/** Show a tab of the console, opening it if it was collapsed. */
export function showConsoleTab(tab: ConsoleTab): void {
  set({ consoleTab: tab });
  if (!useWb.getState().consoleOpen) setConsoleOpen(true);
}

// A small hook for browser tests and for scripting from the console: the
// project text as the app holds it.
(globalThis as { gadgetlab?: unknown }).gadgetlab = { text: () => get().text };
