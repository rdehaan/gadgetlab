// State of the canvas and the fact table (spec §8). The text stays the source
// of truth: every edit here is turned into a text change by core's
// `editBlock` and applied through the editor, so canvas and text share one
// undo history. This file holds only view state: the tool, the selection,
// positions of elements that have none in the text, the painted witness and
// the pins of explore mode.
import { create } from 'zustand';
import {
  editBlock,
  EditError,
  explore,
  factsAt,
  factSpans,
  factsOfElement,
  getBlock,
  groundFacts,
  instanceWitnesses,
  isFactBlock,
  rowWitnesses,
  type EditOp,
  type ExploreResult,
  type FactBlock,
  type GroundFact,
  type GroundResult,
  type Pin,
  type Point,
  type Problem,
} from '@gadgetlab/core';
import { engineFor, getEditorBridge, log, reparseNow, useWb } from '../store';

export interface Painted {
  block: string;
  title: string;
  /** The atoms painted now. */
  atoms: string[];
  /** For a relation row or an instance: all the witnesses fetched, and which one is shown. */
  list?: string[][];
  index?: number;
  complete?: boolean;
  /** The row of the relation the witnesses belong to. */
  row?: string[];
}

export interface Clipboard {
  problem: string;
  facts: { pred: string; args: string[] }[];
  elements: string[];
  ports: string[];
  positions: Record<string, Point>;
}

export interface CanvasState {
  mode: 'graph' | 'table';
  /** `select`, `pan`, or `<kind>:<pred>/<arity>` for a drawing tool. */
  tool: string;
  /** Selected element ids. */
  selection: string[];
  /** Selected links and hyperedges, by fact. */
  selectedFacts: string[];
  /** The ground facts of the active block: the last good ones while the text is broken (rule 7). */
  ground: { block: string; result: GroundResult; facts: GroundFact[]; stale: string | null } | null;
  /** Positions of elements that have none in the `layout` block, per block. */
  auto: Record<string, Record<string, Point>>;
  painted: Painted | null;
  exploring: boolean;
  pins: Pin[];
  explored: ExploreResult | null;
  busy: boolean;
  snap: boolean;
  clipboard: Clipboard | null;
  message: string | null;
}

export const useCanvas = create<CanvasState>(() => ({
  mode: 'graph',
  tool: 'select',
  selection: [],
  selectedFacts: [],
  ground: null,
  auto: {},
  painted: null,
  exploring: false,
  pins: [],
  explored: null,
  busy: false,
  snap: true,
  clipboard: null,
  message: null,
}));

const get = useCanvas.getState;
const set = useCanvas.setState;

export const GRID = 20;

/** The active block if the canvas can show it, with its problem. */
export function activeFactBlock(): { block: FactBlock; problem: Problem } | undefined {
  const { project, active } = useWb.getState();
  const b = active ? project.byName.get(active) : undefined;
  if (!isFactBlock(b)) return undefined;
  const problem = getBlock(project, b.problem.name, 'problem');
  return problem ? { block: b, problem } : undefined;
}

// ---------------------------------------------------------------------------
// Grounding follows the project and the active tab

let groundSeq = 0;

async function refreshGround(): Promise<void> {
  const seq = ++groundSeq;
  const { project } = useWb.getState();
  const found = activeFactBlock();
  if (!found) {
    set({ ground: null, selection: [], selectedFacts: [] });
    return;
  }
  const { block } = found;
  const prev = get().ground?.block === block.name ? get().ground : null;
  // rule 7: while the text has a syntax error, the canvas keeps the last good state
  const syntax = project.diagnostics.find(
    (d) =>
      d.severity === 'error' &&
      d.source === 'parser' &&
      (d.block === block.name || d.block === undefined),
  );
  if (syntax && prev) {
    set({ ground: { ...prev, stale: `The text has a syntax error: ${syntax.message}` } });
    return;
  }
  const result = await groundFacts(project, block, engineFor('interactive'));
  if (seq !== groundSeq) return;
  if (result.status !== 'ok' && prev) {
    set({ ground: { ...prev, stale: result.message ?? 'The facts cannot be grounded.' } });
    return;
  }
  const ids = new Set<string>();
  for (const f of result.facts) for (const a of f.args) ids.add(a);
  if (block.kind === 'gadget') for (const p of block.ports) ids.add(p.key);
  const facts = new Set(result.facts.map((f) => f.key));
  set((s) => ({
    ground: {
      block: block.name,
      result,
      facts: result.facts,
      stale: syntax
        ? `The text has a syntax error: ${syntax.message}`
        : result.status !== 'ok'
          ? (result.message ?? null)
          : null,
    },
    selection: prev ? s.selection.filter((id) => ids.has(id)) : [],
    selectedFacts: prev ? s.selectedFacts.filter((f) => facts.has(f)) : [],
  }));
}

let lastProject: unknown;
let lastActive: unknown;
useWb.subscribe((s) => {
  if (s.project === lastProject && s.active === lastActive) return;
  const projectChanged = s.project !== lastProject;
  const activeChanged = s.active !== lastActive;
  lastProject = s.project;
  lastActive = s.active;
  if (activeChanged) set({ tool: 'select', message: null });
  // a painted witness belongs to the text it was computed for
  if (get().painted && (projectChanged || activeChanged)) set({ painted: null });
  if (activeChanged && get().exploring) set({ exploring: false, pins: [], explored: null });
  void refreshGround().then(() => {
    if (get().exploring) void runExplore();
    markSelection();
  });
});

// ---------------------------------------------------------------------------
// Edits

/** Applies edit operations to the active block, as one undoable step. Returns false if it failed. */
export function applyOps(ops: EditOp[]): boolean {
  const found = activeFactBlock();
  const editor = getEditorBridge();
  if (!found || !editor || !ops.length) return false;
  if (get().ground?.stale) {
    set({ message: 'Fix the text first: the canvas shows its last good state.' });
    return false;
  }
  const { text, fileName } = useWb.getState();
  try {
    const r = editBlock(text, found.block.name, ops, { fileName, problem: found.problem });
    if (r.change) {
      editor.apply([r.change]);
      void reparseNow();
    }
    set({ message: null });
    return true;
  } catch (e) {
    if (!(e instanceof EditError)) throw e;
    set({ message: e.message });
    return false;
  }
}

export function canEdit(): boolean {
  const found = activeFactBlock();
  return !!found && !found.block.readOnly && !get().ground?.stale;
}

export function undo(): void {
  getEditorBridge()?.undo();
}
export function redo(): void {
  getEditorBridge()?.redo();
}

// ---------------------------------------------------------------------------
// Selection, and its link with the text

export function select(ids: string[], facts: string[] = []): void {
  set({ selection: ids, selectedFacts: facts });
  markSelection();
}

/** Highlights the fact statements of the canvas selection in the editor. */
function markSelection(): void {
  const found = activeFactBlock();
  const g = get().ground;
  const editor = getEditorBridge();
  if (!editor) return;
  if (!found || !g || g.block !== found.block.name || g.stale) return editor.mark([]);
  if (found.block.file.name !== useWb.getState().fileName) return editor.mark([]);
  const keys = new Set(get().selectedFacts);
  for (const id of get().selection)
    for (const f of factsOfElement(found.problem, g.facts, id)) keys.add(f.key);
  editor.mark(keys.size ? factSpans(found.block, g.facts, keys) : []);
}

/** The cursor moved in the text: select the elements of the fact statement under it. */
export function selectFromText(offset: number): void {
  const found = activeFactBlock();
  const g = get().ground;
  if (!found || !g || g.block !== found.block.name || g.stale) return;
  const facts = factsAt(found.block, g.facts, offset);
  if (!facts.length) return;
  const ids = new Set<string>();
  for (const f of facts) {
    const decl = found.problem.instanceSig.find(
      (d) => d.name === f.pred && d.args.length === f.args.length,
    );
    decl?.args.forEach((sort, k) => {
      if (sort === 'elem') ids.add(f.args[k]!);
    });
  }
  set({ selection: [...ids], selectedFacts: facts.map((f) => f.key) });
  markSelection();
}

// ---------------------------------------------------------------------------
// Witness overlay

/** Paints atoms on the canvas of a block (a counterexample's witness). */
export function paintAtoms(block: string, atoms: string[], title: string): void {
  set({ painted: { block, atoms, title }, exploring: false });
}

/** Paints the witnesses of one row of a gadget's relation; arrow keys step through them. */
export async function paintRow(gadget: string, row: string[]): Promise<void> {
  const { project } = useWb.getState();
  const g = getBlock(project, gadget, 'gadget');
  if (!g) return;
  set({ busy: true });
  try {
    const r = await rowWitnesses(project, g, row, engineFor('interactive'));
    if (useWb.getState().project !== project) return;
    if (r.status !== 'ok') {
      set({ painted: null, message: `No witness to paint: ${r.message ?? r.status}.` });
      return;
    }
    set({
      painted: {
        block: gadget,
        title: row.join(' ') || 'the empty state',
        atoms: [...row, ...r.witnesses[0]!],
        list: r.witnesses,
        index: 0,
        complete: r.complete,
        row,
      },
      exploring: false,
      message: null,
    });
  } finally {
    set({ busy: false });
  }
}

/** Solves the active instance and paints its solutions. */
export async function paintInstance(): Promise<void> {
  const { project } = useWb.getState();
  const found = activeFactBlock();
  if (!found || found.block.kind !== 'instance') return;
  set({ busy: true });
  try {
    const r = await instanceWitnesses(project, found.block, engineFor('interactive'));
    if (useWb.getState().project !== project) return;
    for (const d of r.diagnostics) if (d.severity === 'error') log(d.message, 'error');
    if (r.status === 'none') {
      set({ painted: null, message: 'This is a no-instance: it has no solution.' });
    } else if (r.status !== 'ok') {
      set({ painted: null, message: `Not solved: ${r.message ?? r.status}.` });
    } else {
      set({
        painted: {
          block: found.block.name,
          title: 'solution',
          atoms: r.witnesses[0]!,
          list: r.witnesses,
          index: 0,
          complete: r.complete,
          row: [],
        },
        exploring: false,
        message: null,
      });
    }
  } finally {
    set({ busy: false });
  }
}

export function stepWitness(delta: number): void {
  const p = get().painted;
  if (!p?.list || p.index === undefined) return;
  const n = p.list.length;
  const index = (((p.index + delta) % n) + n) % n;
  set({ painted: { ...p, index, atoms: [...(p.row ?? []), ...p.list[index]!] } });
}

export function clearPainted(): void {
  set({ painted: null });
}

// ---------------------------------------------------------------------------
// Explore mode

let exploreSeq = 0;

async function runExplore(): Promise<void> {
  const seq = ++exploreSeq;
  const { project } = useWb.getState();
  const found = activeFactBlock();
  if (!found) return;
  set({ busy: true });
  try {
    const r = await explore(project, found.block, get().pins, engineFor('interactive'));
    if (seq !== exploreSeq) return;
    set({ explored: r });
  } catch (e) {
    if (seq === exploreSeq) set({ explored: null, message: (e as Error).message });
  } finally {
    if (seq === exploreSeq) set({ busy: false });
  }
}

export function setExploring(on: boolean): void {
  set({ exploring: on, painted: null, ...(on ? {} : { pins: [], explored: null }) });
  if (on) void runExplore();
}

/** Pins an atom true or false; pinning it the same way again removes the pin. */
export function togglePin(atom: string, negated: boolean): void {
  const pins = get().pins;
  const same = pins.find((p) => p.atom === atom);
  const rest = pins.filter((p) => p.atom !== atom);
  set({
    pins:
      same && !!same.negated === negated
        ? rest
        : [...rest, { atom, ...(negated ? { negated } : {}) }],
  });
  void runExplore();
}

export function clearPins(): void {
  set({ pins: [] });
  void runExplore();
}

// ---------------------------------------------------------------------------
// Small setters

export function setTool(tool: string): void {
  set({ tool });
}
export function setMode(mode: CanvasState['mode']): void {
  set({ mode });
}
export function setSnap(snap: boolean): void {
  set({ snap });
}
export function setAuto(block: string, positions: Record<string, Point>): void {
  set((s) => ({ auto: { ...s.auto, [block]: { ...s.auto[block], ...positions } } }));
}
export function setClipboard(clipboard: Clipboard): void {
  set({ clipboard });
}
export function setMessage(message: string | null): void {
  set({ message });
}
