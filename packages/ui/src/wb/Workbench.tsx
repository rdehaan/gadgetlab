// The workbench (spec §8): toolbar, project tree, editor with tabs, results
// panel and console, plus the start screen, the settings dialog and Help.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_LIMITS,
  LIMIT_DOCS,
  outline,
  type Limits,
  type ObjectState,
  type OutlineItem,
} from '@gadgetlab/core';
import { readFragment } from '../fragment';
import { CanvasPane, useHasCanvas } from './canvas/CanvasPane';
import { Console } from './Console';
import { Editor } from './Editor';
import { Help } from './Help';
import { recentProjects, deleteStoredProject, type StoredProject } from './persist';
import { Results } from './Results';
import { StatusBadge } from './StatusBadge';
import {
  BLANK_PROJECT,
  closeHelp,
  closeTab,
  getEditorBridge,
  openFile,
  openFileObject,
  openHelp,
  openProject,
  openTab,
  restoreSession,
  revealBlock,
  runAll,
  saveFile,
  setLimits,
  setSettingsOpen,
  showStart,
  useWb,
} from './store';

const exampleFiles = import.meta.glob('../../../../examples/*.gdg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const EXAMPLES = Object.entries(exampleFiles).map(([path, text]) => {
  const file = path.replace(/^.*\//, '');
  const first = /^%\s*(.+)$/m.exec(text)?.[1];
  return { file, text, title: first ?? file };
});

export function Workbench() {
  const screen = useWb((s) => s.screen);
  const help = useWb((s) => s.help);
  const settingsOpen = useWb((s) => s.settingsOpen);

  useEffect(() => {
    void restoreSession();
    const fromHash = () => {
      const page = readFragment().get('help');
      if (page) {
        const [id, anchor] = page.split('#');
        useWb.setState({ help: id!, helpAnchor: anchor ?? null });
      } else if (useWb.getState().help) useWb.setState({ help: null });
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        if (useWb.getState().help) closeHelp();
        else openHelp(contextPage());
      } else if (e.key === 'Escape' && useWb.getState().help) {
        closeHelp();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (useWb.getState().screen === 'workbench') void saveFile();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void openFile();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', fromHash);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className="wb" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <Toolbar />
      {screen === 'loading' && <p className="wb-loading muted">Loading…</p>}
      {screen === 'start' && <StartScreen />}
      {screen === 'workbench' && <Main />}
      {settingsOpen && <Settings />}
      {help && <Help />}
    </div>
  );
}

function onDrop(e: React.DragEvent) {
  const file = e.dataTransfer.files[0];
  if (file && /\.gdg$|\.txt$/i.test(file.name)) {
    e.preventDefault();
    void openFileObject(file);
  }
}

/** The help page that matches what is on screen (F1). */
function contextPage(): string {
  const { screen, active, project } = useWb.getState();
  if (screen !== 'workbench' || !active) return 'guide/getting-started';
  const b = project.byName.get(active);
  if (b?.kind === 'property' || b?.kind === 'contract') return 'guide/properties';
  if (b?.kind === 'reduction' || b?.kind === 'test') return 'guide/reductions';
  if (document.activeElement?.closest('.cp')) return 'guide/canvas';
  return 'guide/workbench';
}

function Toolbar() {
  const screen = useWb((s) => s.screen);
  const fileName = useWb((s) => s.fileName);
  const unsaved = useWb((s) => s.unsaved);
  const jobs = useWb((s) => s.snap.jobs.length);
  const inWb = screen === 'workbench';
  return (
    <header className="wb-toolbar" role="toolbar" aria-label="Workbench">
      <strong className="wb-brand">GadgetLab</strong>
      <button onClick={showStart} title="New project or example">
        New
      </button>
      <button onClick={() => void openFile()} title="Open a .gdg file (Ctrl+O)">
        Open
      </button>
      <button onClick={() => void saveFile()} disabled={!inWb} title="Save (Ctrl+S)">
        Save
      </button>
      <span className="wb-sep" />
      <button onClick={() => getEditorBridge()?.undo()} disabled={!inWb} title="Undo (Ctrl+Z)">
        Undo
      </button>
      <button
        onClick={() => getEditorBridge()?.redo()}
        disabled={!inWb}
        title="Redo (Ctrl+Shift+Z)"
      >
        Redo
      </button>
      <span className="wb-sep" />
      <button
        className="primary"
        onClick={runAll}
        disabled={!inWb}
        title="Run every check that is not up to date"
      >
        Run all checks
      </button>
      <button disabled title="Export a project fragment: milestone 8">
        Export
      </button>
      <button disabled title="Share link: milestone 8">
        Share
      </button>
      <span className="wb-spacer" />
      {inWb && (
        <span className="wb-file muted" data-testid="file-name">
          {fileName}
          {unsaved ? ' •' : ''}
          {jobs > 0 ? ` · ${jobs} job${jobs === 1 ? '' : 's'}` : ''}
        </span>
      )}
      <button onClick={() => setSettingsOpen(true)}>Settings</button>
      <button onClick={() => openHelp(contextPage())} title="Help (F1)">
        Help
      </button>
    </header>
  );
}

function Main() {
  return (
    <div className="wb-main">
      <ProjectTree />
      <section className="wb-centre" aria-label="Editor">
        <Tabs />
        <IncludedNotice />
        <Split />
      </section>
      <Results />
      <Console />
    </div>
  );
}

const SPLIT_KEY = 'gadgetlab.split';

/** The canvas above the text, with a divider that can be dragged or moved with the arrow keys. */
function Split() {
  const hasCanvas = useHasCanvas();
  const host = useRef<HTMLDivElement>(null);
  const [frac, setFrac] = useState(() => {
    try {
      const v = Number(localStorage.getItem(SPLIT_KEY));
      if (v >= 0.15 && v <= 0.85) return v;
    } catch {
      // no storage: the default
    }
    return 0.55;
  });
  const store = (v: number) => {
    const f = Math.min(0.85, Math.max(0.15, v));
    setFrac(f);
    try {
      localStorage.setItem(SPLIT_KEY, String(f));
    } catch {
      // not persisted
    }
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const box = host.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => store((ev.clientY - box.top) / box.height);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };
  return (
    <div className="wb-split" ref={host}>
      {hasCanvas && (
        <>
          <div className="wb-split-top" style={{ flexBasis: `${frac * 100}%` }}>
            <CanvasPane />
          </div>
          <div
            className="wb-splitter"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize the canvas and the text"
            aria-valuenow={Math.round(frac * 100)}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') store(frac - 0.05);
              if (e.key === 'ArrowDown') store(frac + 0.05);
            }}
          />
        </>
      )}
      <Editor />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Project tree

function ProjectTree() {
  const project = useWb((s) => s.project);
  const objects = useWb((s) => s.snap.objects);
  const active = useWb((s) => s.active);
  const groups = useMemo(() => outline(project), [project]);
  const byName = useMemo(() => new Map(objects.map((o) => [o.name, o])), [objects]);
  return (
    <nav className="wb-tree" aria-label="Project tree">
      {groups.length === 0 && <p className="muted small">The project has no blocks yet.</p>}
      {groups.map((g) => (
        <div key={g.label} className="wb-tree-group">
          <h3>{g.label}</h3>
          <ul>
            {g.items.map((it) => (
              <TreeItem key={`${it.name}@${it.start}`} item={it} byName={byName} active={active} />
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function TreeItem({
  item,
  byName,
  active,
}: {
  item: OutlineItem;
  byName: Map<string, ObjectState>;
  active: string | null;
}) {
  const state = byName.get(item.name);
  // gadgets are dragged from the tree onto a composite's canvas to place them (spec §8)
  const draggable = item.kind === 'gadget' || item.kind === 'composite' || item.kind === 'stub';
  return (
    <li>
      <button
        className={`wb-tree-item${active === item.name ? ' active' : ''}`}
        data-testid={`tree-${item.name}`}
        draggable={draggable}
        onDragStart={(e) => {
          if (!draggable) return;
          e.dataTransfer.setData('application/x-gadgetlab-gadget', item.name);
          e.dataTransfer.setData('text/plain', item.name);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => {
          openTab(item.name, true);
          revealBlock(item.name);
        }}
        title={`${item.kind}${item.readOnly ? ' (included, read-only)' : ''}`}
      >
        <span className={`wb-kind k-${item.kind}`}>{kindIcon(item.kind)}</span>
        <span className="wb-tree-name">{item.name}</span>
        {state && <StatusBadge state={state} compact />}
      </button>
      {item.children.length > 0 && (
        <ul>
          {item.children.map((c) => (
            <TreeItem key={`${c.name}@${c.start}`} item={c} byName={byName} active={active} />
          ))}
        </ul>
      )}
    </li>
  );
}

function kindIcon(kind: string): string {
  const icons: Record<string, string> = {
    problem: 'P',
    instance: 'I',
    gadget: 'G',
    composite: 'C',
    stub: 'S',
    property: '∀',
    contract: '≡',
    implement: '⇐',
    reduction: '→',
    test: 'T',
  };
  return icons[kind] ?? '·';
}

// ---------------------------------------------------------------------------
// Tabs

function Tabs() {
  const tabs = useWb((s) => s.tabs);
  const active = useWb((s) => s.active);
  if (tabs.length === 0)
    return (
      <div className="wb-tabs empty muted small">
        Select an object in the project tree, or move the cursor into a block.
      </div>
    );
  return (
    <div className="wb-tabs" role="tablist" aria-label="Open objects">
      {tabs.map((t) => (
        <div
          key={t.name}
          className={`wb-tab${t.name === active ? ' active' : ''}${t.pinned ? '' : ' preview'}`}
        >
          <button
            role="tab"
            aria-selected={t.name === active}
            onClick={() => {
              openTab(t.name, true);
              revealBlock(t.name);
            }}
          >
            {t.name}
          </button>
          <button
            className="wb-tab-close"
            aria-label={`Close ${t.name}`}
            onClick={() => closeTab(t.name)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/** Blocks of included files are read-only; their text is shown in the results panel. */
function IncludedNotice() {
  const active = useWb((s) => s.active);
  const project = useWb((s) => s.project);
  const b = active ? project.byName.get(active) : undefined;
  if (!b || !b.readOnly) return null;
  return (
    <p className="wb-banner">
      <code>{b.name}</code> comes from the included file <code>{b.file.name}</code> and is
      read-only.
    </p>
  );
}

// ---------------------------------------------------------------------------
// Start screen

function StartScreen() {
  const [recent, setRecent] = useState<StoredProject[] | null>(null);
  useEffect(() => {
    void recentProjects().then(setRecent);
  }, []);
  return (
    <main className="wb-start">
      <section>
        <h2>Start</h2>
        <p className="muted">
          GadgetLab checks reduction gadgets exhaustively with clingo, in your browser. Open an
          example, start from a blank project, or open a <code>.gdg</code> file.
        </p>
        <div className="wb-cards">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.file}
              className="wb-card"
              data-testid={`example-${ex.file}`}
              onClick={() => void openProject(ex.text, ex.file)}
            >
              <strong>{ex.file}</strong>
              <span className="muted small">{ex.title}</span>
            </button>
          ))}
          <button
            className="wb-card"
            data-testid="blank-project"
            onClick={() => void openProject(BLANK_PROJECT, 'project.gdg')}
          >
            <strong>Blank project</strong>
            <span className="muted small">Only the version line</span>
          </button>
          <button className="wb-card" onClick={() => void openFile()}>
            <strong>Open a file…</strong>
            <span className="muted small">Or drop a .gdg file here</span>
          </button>
        </div>
        <p className="small">
          New here? Read <a href="#help=guide/getting-started">Getting started</a> and the{' '}
          <a href="#help=guide/tutorial">tutorial</a>. The milestone-0 ASP playground is at{' '}
          <a href="#playground">#playground</a>.
        </p>
      </section>
      <section>
        <h2>Recent projects</h2>
        {recent === null ? (
          <p className="muted small">Loading…</p>
        ) : recent.length === 0 ? (
          <p className="muted small">None yet. Projects are saved in this browser as you edit.</p>
        ) : (
          <ul className="wb-recent">
            {recent.map((p) => (
              <li key={p.id}>
                <button onClick={() => void openProject(p.text, p.name, { id: p.id })}>
                  {p.name}
                </button>
                <span className="muted small"> {new Date(p.updatedAt).toLocaleString()} </span>
                <button
                  className="wb-link"
                  aria-label={`Forget ${p.name}`}
                  onClick={() =>
                    void deleteStoredProject(p.id).then(() => recentProjects().then(setRecent))
                  }
                >
                  forget
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Settings

function Settings() {
  const limits = useWb((s) => s.limits);
  const [draft, setDraft] = useState<Limits>(limits);
  const keys = Object.keys(LIMIT_DOCS) as (keyof Limits)[];
  return (
    <div className="wb-modal" role="dialog" aria-modal="true" aria-label="Settings">
      <form
        className="wb-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void setLimits(draft);
          setSettingsOpen(false);
        }}
      >
        <h2>Settings: limits</h2>
        <p className="muted small">
          Results checked under different limits are Stale. Hitting a limit gives Unknown, never
          Verified.
        </p>
        {keys.map((k) => (
          <label key={k} className="wb-field">
            <span>{LIMIT_DOCS[k].label}</span>
            <span>
              <input
                type="number"
                min={1}
                value={draft[k]}
                onChange={(e) =>
                  setDraft({ ...draft, [k]: Math.max(1, Number(e.target.value) || 1) })
                }
              />{' '}
              <span className="muted small">{LIMIT_DOCS[k].unit}</span>
            </span>
          </label>
        ))}
        <div className="row">
          <button className="primary" type="submit">
            Save
          </button>
          <button type="button" onClick={() => setDraft({ ...DEFAULT_LIMITS })}>
            Defaults
          </button>
          <button type="button" onClick={() => setSettingsOpen(false)}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
