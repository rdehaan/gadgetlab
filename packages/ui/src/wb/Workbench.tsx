// The workbench (spec §8): toolbar, project tree, editor with tabs, results
// panel and console, plus the start screen, the settings dialog and Help.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_LIMITS,
  LIMIT_DOCS,
  outline,
  isCopyOf,
  parseNotes,
  VERSION,
  type Limits,
  type ObjectState,
  type OutlineItem,
} from '@gadgetlab/core';
import { readFragment } from '../fragment';
import {
  nextThemeChoice,
  setThemeChoice,
  THEME_CHOICES,
  useTheme,
  type ThemeChoice,
} from '../theme';
import { CanvasPane, useHasCanvas } from './canvas/CanvasPane';
import { Console } from './Console';
import { Editor } from './Editor';
import { Dialog } from './Dialog';
import { ShareDialog } from './Share';
import { Tour } from './Tour';
import { TransferDialog } from './Transfer';
import { NewProblemDialog } from './NewProblem';
import { LibraryDialog } from './Library';
import { HandoffDialog, loadVersionFromFile, SketchDialog, waitingByBlock } from './Notes';
import { recentProjects, deleteStoredProject, type StoredProject } from './persist';
import { Results } from './Results';
import { StatusBadge } from './StatusBadge';
import {
  backToWorkbench,
  BLANK_PROJECT,
  canChooseFolder,
  chooseIncludeFolder,
  closeHelp,
  closeTab,
  exampleLink,
  getEditorBridge,
  log,
  openFile,
  openFileObject,
  openFromAddress,
  openHelp,
  openProject,
  openStored,
  openTab,
  refreshIncludedFile,
  restoreSession,
  revealBlock,
  runAll,
  saveFile,
  setDialog,
  setLimits,
  setSettingsOpen,
  showConsoleTab,
  showStart,
  startTour,
  useWb,
} from './store';
import { EXAMPLES, GALLERY } from './examples';

export { EXAMPLES };

// Help brings the Markdown renderer and every help page: a chunk of its own
const Help = lazy(() => import('./Help').then((m) => ({ default: m.Help })));

export function Workbench() {
  const screen = useWb((s) => s.screen);
  const help = useWb((s) => s.help);
  const settingsOpen = useWb((s) => s.settingsOpen);
  const dialog = useWb((s) => s.dialog);

  useEffect(() => {
    // a link to a project wins over the project that was open last
    void openFromAddress().then((opened) => (opened ? undefined : restoreSession()));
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
      {screen === 'workbench' && <Tour />}
      {settingsOpen && <Settings />}
      {dialog === 'share' && <ShareDialog />}
      {dialog === 'transfer' && <TransferDialog />}
      {dialog === 'problem' && <NewProblemDialog />}
      {dialog === 'library' && <LibraryDialog />}
      {dialog === 'handoff' && <HandoffDialog />}
      {dialog === 'sketch' && <SketchDialog />}
      {help && (
        <Suspense fallback={null}>
          <Help />
        </Suspense>
      )}
    </div>
  );
}

function onDrop(e: React.DragEvent) {
  const file = e.dataTransfer.files[0];
  if (file && /\.gdg$|\.txt$/i.test(file.name)) {
    e.preventDefault();
    // M25: a copy of the open project's file is its new version (from the AI); others open as projects
    const { screen, fileName } = useWb.getState();
    if (screen === 'workbench' && isCopyOf(fileName, file.name)) void loadVersionFromFile(file);
    else void openFileObject(file);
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
      <button
        onClick={() => setDialog('problem')}
        disabled={!inWb}
        title="Add a new problem to the project, from a shape and a kind of witness"
        data-testid="new-problem"
      >
        New problem
      </button>
      <button
        onClick={() => setDialog('library')}
        disabled={!inWb}
        title="The standard library: problems with known answers, ready to include"
        data-testid="open-library"
      >
        Library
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
        data-tour="run-all"
        onClick={runAll}
        disabled={!inWb}
        title="Run every check that is not up to date"
      >
        Run all checks
      </button>
      <button
        onClick={() => setDialog('transfer')}
        disabled={!inWb}
        title="Export the project or a fragment; import a fragment"
      >
        Export
      </button>
      <button
        data-tour="share"
        onClick={() => setDialog('share')}
        disabled={!inWb}
        title="A link that carries this project"
      >
        Share
      </button>
      <span className="wb-spacer" />
      {inWb && (
        <span className="wb-file muted" data-testid="file-name" title={fileName}>
          {fileName}
          {unsaved ? ' •' : ''}
        </span>
      )}
      {inWb && jobs > 0 && (
        <button
          className="wb-jobs-button"
          data-testid="jobs-button"
          onClick={() => showConsoleTab('jobs')}
          title="Checks running or queued; click to see them and cancel"
        >
          <span className="wb-spinner" aria-hidden="true" />
          {jobs} job{jobs === 1 ? '' : 's'}
        </button>
      )}
      <ThemeToggle />
      <button onClick={() => setSettingsOpen(true)} title="Limits and colour theme">
        Settings
      </button>
      <button data-tour="help" onClick={() => openHelp(contextPage())} title="Help (F1)">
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
  // review notes (M19): open threads that wait for the author, per block
  const notes = useMemo(() => waitingByBlock(parseNotes(project)), [project]);
  return (
    <nav className="wb-tree" aria-label="Project tree">
      {groups.length === 0 && <p className="muted small">The project has no blocks yet.</p>}
      {groups.map((g) => (
        <div key={g.label} className="wb-tree-group">
          <h3>{g.label}</h3>
          <ul>
            {g.items.map((it) => (
              <TreeItem
                key={`${it.name}@${it.start}`}
                item={it}
                byName={byName}
                active={active}
                notes={notes}
              />
            ))}
          </ul>
        </div>
      ))}
      <IncludedFiles />
    </nav>
  );
}

/**
 * The included files (spec §3, "Includes"): where each came from, that it is
 * read-only, when it was fetched, and a button to fetch it again.
 */
function IncludedFiles() {
  const includes = useWb((s) => s.includes);
  const folderName = useWb((s) => s.folderName);
  const origin = useWb((s) => s.origin);
  const unresolved = useWb((s) =>
    s.snap.diagnostics.some((d) => d.message.startsWith('cannot load include')),
  );
  if (includes.length === 0 && !unresolved) return null;
  return (
    <div className="wb-tree-group wb-includes" data-testid="includes">
      <h3>Included files</h3>
      <ul>
        {includes.map((i) => (
          <li key={i.path} className="wb-include" data-testid={`include-${i.path}`}>
            <span className="wb-include-name" title={i.url ?? i.path}>
              <span role="img" aria-label="read-only">
                🔒
              </span>{' '}
              {i.path.replace(/^.*\//, '')}
            </span>
            <span className="muted small">
              {i.source === 'library'
                ? 'standard library, bundled with the app'
                : i.source === 'bundled'
                  ? 'bundled with the app'
                  : i.source === 'folder'
                    ? `from the folder ${folderName ?? ''}`
                    : `fetched ${new Date(i.fetchedAt ?? 0).toLocaleString()}`}
            </span>
            {i.url && (
              <button
                className="wb-link"
                aria-label={`Refresh ${i.path}`}
                title={`Fetch ${i.url} again`}
                onClick={() => void refreshIncludedFile(i.url!)}
              >
                refresh
              </button>
            )}
          </li>
        ))}
      </ul>
      {!origin && canChooseFolder() && (
        <button
          className="wb-link small"
          data-testid="choose-folder"
          title="Relative includes are read from this folder"
          onClick={() => void chooseIncludeFolder()}
        >
          {folderName ? `Folder: ${folderName} (change…)` : 'Choose the project folder…'}
        </button>
      )}
      {unresolved && !canChooseFolder() && !origin && (
        <p className="muted small">
          This browser cannot open a folder. Include the file by its https URL instead.
        </p>
      )}
    </div>
  );
}

function TreeItem({
  item,
  byName,
  active,
  notes,
}: {
  item: OutlineItem;
  byName: Map<string, ObjectState>;
  active: string | null;
  notes: Map<string, number>;
}) {
  const state = byName.get(item.name);
  const waiting = notes.get(item.name) ?? 0;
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
        {waiting > 0 && (
          <span
            className="wb-note-badge"
            title={`${waiting} review note${waiting === 1 ? '' : 's'} waiting for you`}
            aria-label={`${waiting} review notes waiting for you`}
            data-testid={`tree-notes-${item.name}`}
          >
            ✎{waiting}
          </span>
        )}
        {state && <StatusBadge state={state} compact />}
      </button>
      {item.children.length > 0 && (
        <ul>
          {item.children.map((c) => (
            <TreeItem
              key={`${c.name}@${c.start}`}
              item={c}
              byName={byName}
              active={active}
              notes={notes}
            />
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
    generator: '∗',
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
    <div
      className="wb-tabs"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const k = tabs.findIndex((t) => t.name === active);
        const next = tabs[(k + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        if (!next) return;
        openTab(next.name, true);
        const buttons = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
        buttons[tabs.indexOf(next)]?.focus();
      }}
    >
      {/* the tab list owns the tabs only: each tab's close button stands beside it */}
      <div
        role="tablist"
        aria-label="Open objects"
        aria-owns={tabs.map((t) => `objtab-${t.name}`).join(' ')}
      />
      {tabs.map((t) => (
        <div
          key={t.name}
          className={`wb-tab${t.name === active ? ' active' : ''}${t.pinned ? '' : ' preview'}`}
        >
          <button
            role="tab"
            id={`objtab-${t.name}`}
            aria-selected={t.name === active}
            tabIndex={t.name === active ? 0 : -1}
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

/**
 * After the start screen, put the keyboard focus where work begins: the tour's panel when a tour
 * runs, else the active item of the project tree, else its first item.
 */
function focusWorkbench() {
  requestAnimationFrame(() => {
    const el =
      document.querySelector<HTMLElement>('[data-testid="tour"] button') ??
      document.querySelector<HTMLElement>('.wb-tree-item.active') ??
      document.querySelector<HTMLElement>('.wb-tree-item');
    el?.focus();
  });
}

function StartScreen() {
  const [recent, setRecent] = useState<StoredProject[] | null>(null);
  const message = useWb((s) => s.startMessage);
  useEffect(() => {
    void recentProjects().then(setRecent);
  }, []);
  const current = useWb((s) => (s.id !== null ? s.fileName : null));
  const open = async (file: string, text: string, tour: boolean) => {
    await openProject(text, file);
    if (tour) startTour(file);
    focusWorkbench();
  };
  return (
    <main className="wb-start">
      <section>
        <h2>Start</h2>
        {message && (
          <p className="wb-alert" role="alert" data-testid="start-message">
            {message}
          </p>
        )}
        <p className="muted">
          GadgetLab checks reduction gadgets exhaustively with clingo, in your browser. Take the
          tour of an example, start from a blank project, or open a <code>.gdg</code> file.
        </p>
        {current && (
          <p>
            <button
              className="primary"
              data-testid="back-to-project"
              onClick={() => {
                backToWorkbench();
                focusWorkbench();
              }}
            >
              ← Back to {current}
            </button>
          </p>
        )}
        <h3>Example gallery</h3>
        <ul className="wb-gallery">
          {GALLERY.map((g) => (
            <li key={g.file} className="wb-gallery-card" data-testid={`gallery-${g.file}`}>
              <h4>{g.title}</h4>
              <p className="small">{g.blurb}</p>
              <p className="wb-tags">
                {g.features.map((f) => (
                  <span key={f} className="wb-tag">
                    {f}
                  </span>
                ))}
              </p>
              <div className="row">
                {g.tour.length > 0 && (
                  <button
                    className="primary"
                    data-testid={`tour-${g.file}`}
                    aria-label={`Take the tour of ${g.title}`}
                    onClick={() => void open(g.file, g.text, true)}
                  >
                    Take the tour
                  </button>
                )}
                <button
                  data-testid={`example-${g.file}`}
                  aria-label={`Open ${g.title}`}
                  onClick={() => void open(g.file, g.text, false)}
                >
                  Open
                </button>
                <button
                  className="wb-link small"
                  aria-label={`copy link to ${g.title}`}
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(exampleLink(g.file))
                      .then(() => log(`Copied the link to ${g.file}`))
                      .catch(() => log('The browser did not allow copying', 'error'))
                  }
                >
                  copy link
                </button>
              </div>
            </li>
          ))}
        </ul>
        <h3>Your own project</h3>
        <div className="wb-cards">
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
          <button
            className="wb-card"
            data-testid="sketch-project"
            onClick={() => setDialog('sketch')}
          >
            <strong>From a proof sketch…</strong>
            <span className="muted small">Your sketch, for an AI to build the project from</span>
          </button>
        </div>
        <p className="small">
          New here? Read <a href="#help=guide/getting-started">Getting started</a> and the{' '}
          <a href="#help=guide/tutorial">tutorial</a>, then build a reduction yourself in the{' '}
          <a href="#help=guide/exercise">exercise</a>. For language models there is the{' '}
          <a href="#help=ai">AI reference</a>, also at{' '}
          <a href="./ai-reference.md">ai-reference.md</a> and <a href="./llms.txt">llms.txt</a>. A
          plain ASP playground is at <a href="#playground">#playground</a>.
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
                <button onClick={() => void openStored(p)}>{p.name}</button>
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
        <p className="muted small">GadgetLab {VERSION}</p>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Settings

const THEME_LABEL: Record<ThemeChoice, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' };

/** A 14-pixel icon per theme choice, drawn in the text colour. */
function ThemeIcon({ choice }: { choice: ThemeChoice }) {
  return (
    <svg
      className="wb-theme-icon"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      {choice === 'auto' && (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" stroke="none" />
        </>
      )}
      {choice === 'light' && (
        <>
          <circle cx="8" cy="8" r="3" />
          <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6 13 13M3 13l1.4-1.4M11.6 4.4 13 3" />
        </>
      )}
      {choice === 'dark' && <path d="M13.5 10A6 6 0 0 1 6 2.5a6 6 0 1 0 7.5 7.5z" />}
    </svg>
  );
}

/** The toolbar button that cycles the colour theme: auto, light, dark. */
function ThemeToggle() {
  const { choice, shown } = useTheme();
  const next = nextThemeChoice(choice);
  const now = choice === 'auto' ? `auto (now ${shown}, following the system)` : choice;
  return (
    <button
      className="wb-theme"
      data-testid="theme-toggle"
      onClick={() => setThemeChoice(next)}
      aria-label={`Colour theme: ${now}. Switch to ${THEME_LABEL[next].toLowerCase()}`}
      title={`Colour theme: ${now}. Click for ${THEME_LABEL[next].toLowerCase()}`}
    >
      <ThemeIcon choice={choice} />
      <span className="wb-theme-text">{THEME_LABEL[choice]}</span>
    </button>
  );
}

/** The theme as a radio group, in the settings dialog. It applies at once, without Save. */
function ThemeChoices() {
  const { choice } = useTheme();
  return (
    <fieldset className="wb-theme-choices">
      <legend>Colour theme</legend>
      {THEME_CHOICES.map((c) => (
        <label key={c}>
          <input
            type="radio"
            name="theme"
            value={c}
            checked={choice === c}
            onChange={() => setThemeChoice(c)}
          />{' '}
          {THEME_LABEL[c]}
          {c === 'auto' && <span className="muted small"> (follow the system setting)</span>}
        </label>
      ))}
    </fieldset>
  );
}

function Settings() {
  const limits = useWb((s) => s.limits);
  const [draft, setDraft] = useState<Limits>(limits);
  const keys = Object.keys(LIMIT_DOCS) as (keyof Limits)[];
  return (
    <Dialog label="Settings" onClose={() => setSettingsOpen(false)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void setLimits(draft);
          setSettingsOpen(false);
        }}
      >
        <h2>Settings</h2>
        <ThemeChoices />
        <h3>Limits</h3>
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
        <p className="muted small">GadgetLab {VERSION}</p>
      </form>
    </Dialog>
  );
}
