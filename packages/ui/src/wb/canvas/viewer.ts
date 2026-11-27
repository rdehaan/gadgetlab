// State of the reduction viewer (spec §6, "Results"): which source instance a
// reduction or test tab shows, its expansion, which gadget instances are
// collapsed, and what is painted on each side. Core's `reductionView` does
// the work; this module only remembers what the user opened.
import { create } from 'zustand';
import {
  ComposeError,
  derivedOverlay,
  getBlock,
  instanceFacts,
  reductionView,
  saveInstance,
  type ReductionView,
  type TestFailure,
} from '@gadgetlab/core';
import { engineFor, getEditorBridge, log, openTab, useWb } from '../store';

export interface Shown {
  /** The tab that shows it: a reduction or a test. */
  tab: string;
  reduction: string;
  /** What the source instance is, such as `instance 3 of small` or an instance block's name. */
  title: string;
  facts: string[];
  /** A failure whose witness and derived atoms are painted, when one was opened. */
  failure?: TestFailure;
  result?: ReductionView;
  busy: boolean;
  /** Collapsed gadget instances. */
  collapsed: string[];
  /** Paint the witnesses on both sides. */
  paint: boolean;
}

interface ViewerState {
  /** By tab name. */
  shown: Record<string, Shown>;
}

export const useViewer = create<ViewerState>(() => ({ shown: {} }));

function patch(tab: string, change: Partial<Shown>): void {
  useViewer.setState((s) => {
    const cur = s.shown[tab];
    return cur ? { shown: { ...s.shown, [tab]: { ...cur, ...change } } } : s;
  });
}

/** Drops a tab's expansion; it is recomputed when the tab is shown again. */
function forget(tab: string): void {
  useViewer.setState((s) => {
    const cur = s.shown[tab];
    if (!cur) return s;
    const { result: _old, ...rest } = cur;
    return { shown: { ...s.shown, [tab]: rest } };
  });
}

let seq = 0;

async function compute(tab: string): Promise<void> {
  const cur = useViewer.getState().shown[tab];
  if (!cur) return;
  const { project } = useWb.getState();
  const red = getBlock(project, cur.reduction, 'reduction');
  if (!red) return;
  const mine = ++seq;
  patch(tab, { busy: true });
  try {
    const result = await reductionView(project, red, cur.facts, engineFor('interactive'));
    if (mine !== seq) return;
    patch(tab, { result, busy: false });
  } catch (e) {
    if (mine === seq) patch(tab, { busy: false });
    log(`Cannot expand ${cur.reduction}: ${(e as Error).message}`, 'error');
  }
}

/** Opens a source instance in the viewer of a tab. */
export function showInViewer(
  tab: string,
  reduction: string,
  facts: string[],
  title: string,
  failure?: TestFailure,
): void {
  const prev = useViewer.getState().shown[tab];
  useViewer.setState((s) => ({
    shown: {
      ...s.shown,
      [tab]: {
        tab,
        reduction,
        title,
        facts,
        ...(failure ? { failure } : {}),
        busy: true,
        collapsed: prev?.collapsed ?? [],
        paint: true,
      },
    },
  }));
  void compute(tab);
}

/** Opens a named `instance` block in the viewer of a reduction's tab. */
export async function showInstanceBlock(tab: string, reduction: string, name: string) {
  const { project } = useWb.getState();
  try {
    const facts = await instanceFacts(project, name, engineFor('interactive'));
    showInViewer(tab, reduction, facts, `instance ${name}`);
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    log(`Cannot read ${name}: ${e.message}`, 'error');
  }
}

export function closeViewer(tab: string): void {
  useViewer.setState((s) => {
    const { [tab]: _gone, ...rest } = s.shown;
    return { shown: rest };
  });
}

export function toggleGroup(tab: string, instance: string): void {
  const cur = useViewer.getState().shown[tab];
  if (!cur) return;
  patch(tab, {
    collapsed: cur.collapsed.includes(instance)
      ? cur.collapsed.filter((x) => x !== instance)
      : [...cur.collapsed, instance],
  });
}

export function collapseAll(tab: string, on: boolean): void {
  const cur = useViewer.getState().shown[tab];
  if (!cur) return;
  patch(tab, { collapsed: on ? (cur.result?.target?.groups.map((g) => g.instance) ?? []) : [] });
}

export function setPaint(tab: string, paint: boolean): void {
  patch(tab, { paint });
}

/**
 * What to paint on each side. With a witness-map failure: the input witness
 * on its side and the derived atoms on the other (spec §6, "Failures").
 * Otherwise one solution on each side, when both are yes-instances.
 */
export function overlays(s: Shown): { source: string[]; target: string[]; what: string } {
  const none = { source: [], target: [], what: '' };
  const r = s.result;
  if (!s.paint || !r?.target) return none;
  const f = s.failure;
  if (f?.input && f.level === 'concrete') {
    if (f.kind === 'forward-not-extendable' || f.kind === 'forward-not-solution')
      return {
        source: f.input,
        target: derivedOverlay(r.target.problem, f.derived ?? [], r.target.aliases),
        what:
          f.kind === 'forward-not-solution'
            ? 'the source witness, and the whole target witness the forward map derived'
            : 'the source witness, and the atoms the forward map requires',
      };
    if (f.kind === 'backward-not-solution')
      return {
        source: f.derived ?? [],
        target: f.input,
        what: 'the target witness, and the source witness the backward map derived',
      };
  }
  if (f?.input && (f.kind === 'forward-not-extendable' || f.kind === 'forward-not-solution'))
    return {
      source: f.input,
      target: [],
      what: 'the source witness the forward map was applied to',
    };
  if (f?.derived && f.kind === 'backward-not-solution')
    return { source: f.derived, target: [], what: 'the source witness the backward map derived' };
  // quantified problems: at most the outermost block's deciding move on each side
  if (r.source.witnessNote || r.target.witnessNote) {
    const side = (name: string, x: { witness?: string[]; witnessNote?: string }) =>
      x.witnessNote ? [`${name}: ${x.witnessNote.replace(/`/g, '')}`] : [];
    return {
      source: r.source.witnessNote ? (r.source.witness ?? []) : [],
      target: r.target.witnessNote ? (r.target.witness ?? []) : [],
      what: [...side('source', r.source), ...side('target', r.target)].join('; '),
    };
  }
  if (r.source.answer === 'yes' && r.target.answer === 'yes')
    return {
      source: r.source.witness ?? [],
      target: r.target.witness ?? [],
      what: 'one solution on each side',
    };
  return none;
}

/** Writes facts into a new `instance` block after the tab's block; one undoable edit. */
export function saveAsInstance(
  after: string,
  problem: string,
  facts: string[],
  base: string,
  comment: string,
): void {
  const { project, fileName } = useWb.getState();
  const anchor = project.byName.get(after);
  if (!anchor) return;
  const saved = saveInstance(project, after, problem, facts, base, comment);
  if (saved.file !== fileName) {
    log(`Cannot save an instance after ${after}: it comes from an included file`, 'error');
    return;
  }
  getEditorBridge()?.insert(saved.offset, `\n\n${saved.text}`);
  log(`Saved instance ${saved.name} (${facts.length} facts)`);
  openTab(saved.name, true);
}

// the expansion belongs to the text it was computed for: recompute after an edit
let lastProject: unknown;
useWb.subscribe((s) => {
  if (s.project === lastProject) return;
  lastProject = s.project;
  for (const tab of Object.keys(useViewer.getState().shown)) {
    if (!s.project.byName.has(tab)) closeViewer(tab);
    else if (tab === s.active) void compute(tab);
    else forget(tab);
  }
});
let lastActive: unknown;
useWb.subscribe((s) => {
  if (s.active === lastActive) return;
  lastActive = s.active;
  const cur = s.active ? useViewer.getState().shown[s.active] : undefined;
  if (cur && !cur.result && !cur.busy) void compute(cur.tab);
});
