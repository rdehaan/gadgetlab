// The console (spec §8): diagnostics mapped to source positions, the solver
// log, and the job queue with cancel buttons.
import { useState } from 'react';
import { getPool } from '../engine';
import {
  cancelAll,
  cancelJob,
  getEditorBridge,
  openHelp,
  setConsoleOpen,
  showConsoleTab,
  useWb,
} from './store';

const HEIGHT_KEY = 'gadgetlab.consoleHeight';
const MIN_H = 80;
const DEFAULT_H = 120;

function storedHeight(): number {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY));
    if (v >= MIN_H) return v;
  } catch {
    // no storage: the default
  }
  return DEFAULT_H;
}

/**
 * The console. Its body can be collapsed to the tab strip, which still shows the counts, and
 * resized by dragging its top edge or with the arrow keys on it.
 */
export function Console() {
  const tab = useWb((s) => s.consoleTab);
  const open = useWb((s) => s.consoleOpen);
  const setTab = showConsoleTab;
  const [height, setHeight] = useState(storedHeight);
  const resize = (h: number) => {
    const v = Math.round(Math.min(window.innerHeight * 0.6, Math.max(MIN_H, h)));
    setHeight(v);
    try {
      localStorage.setItem(HEIGHT_KEY, String(v));
    } catch {
      // not persisted
    }
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const startY = e.clientY;
    const startH = height;
    const move = (ev: PointerEvent) => resize(startH + startY - ev.clientY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };
  const diagnostics = useWb((s) => s.snap.diagnostics);
  const jobs = useWb((s) => s.snap.jobs);
  const logEntries = useWb((s) => s.log);
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.length - errors;
  return (
    <section
      className={`wb-console${open ? '' : ' collapsed'}`}
      aria-label="Console"
      style={open ? { height } : undefined}
    >
      {open && (
        <div
          className="wb-console-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the console"
          aria-valuenow={height}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') resize(height + 20);
            if (e.key === 'ArrowDown') resize(height - 20);
          }}
        />
      )}
      <div className="wb-console-tabs">
        <div className="wb-console-tablist" role="tablist" aria-label="Console">
          <button role="tab" aria-selected={tab === 'problems'} onClick={() => setTab('problems')}>
            Problems{' '}
            <span className={errors ? 'n err' : 'n'} data-testid="problem-count">
              {errors} error{errors === 1 ? '' : 's'}, {warnings} warning{warnings === 1 ? '' : 's'}
            </span>
          </button>
          <button role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>
            Log
          </button>
          <button role="tab" aria-selected={tab === 'jobs'} onClick={() => setTab('jobs')}>
            Jobs <span className="n">{jobs.length}</span>
          </button>
        </div>
        <span className="wb-spacer" />
        <button
          className="wb-console-toggle"
          data-testid="console-toggle"
          aria-expanded={open}
          onClick={() => setConsoleOpen(!open)}
          title={open ? 'Collapse the console to this strip' : 'Show the console'}
        >
          {open ? 'Hide ▾' : 'Show ▴'}
        </button>
      </div>
      <div className="wb-console-body" hidden={!open}>
        {tab === 'problems' && (
          <ul className="wb-diags" data-testid="diagnostics">
            {diagnostics.length === 0 && <li className="muted">No problems.</li>}
            {diagnostics.map((d, k) => (
              <li key={k} className={d.severity}>
                <button
                  className="wb-link"
                  onClick={() => {
                    const { fileName, project } = useWb.getState();
                    if (d.file !== fileName || d.line === undefined) return;
                    const f = project.files.find((x) => x.name === fileName);
                    if (!f) return;
                    const lines = f.text.split('\n');
                    let off = 0;
                    for (let l = 1; l < d.line && l <= lines.length; l++)
                      off += lines[l - 1]!.length + 1;
                    getEditorBridge()?.reveal(off + (d.col ?? 1) - 1);
                    getEditorBridge()?.focus();
                  }}
                >
                  {d.file ?? ''}
                  {d.line !== undefined ? `:${d.line}:${d.col ?? 1}` : ''}
                </button>{' '}
                <span className="sev">{d.severity}</span>
                {d.code && (
                  <>
                    {' '}
                    <a
                      href="#help=guide/lint"
                      onClick={(e) => {
                        e.preventDefault();
                        openHelp('guide/lint', d.code!.toLowerCase());
                      }}
                    >
                      {d.code}
                    </a>
                  </>
                )}
                : {d.message}
                {d.source === 'clingo' && <span className="muted"> (clingo)</span>}
              </li>
            ))}
          </ul>
        )}
        {tab === 'log' && (
          <ol className="wb-log">
            {logEntries.length === 0 && <li className="muted">Nothing yet.</li>}
            {[...logEntries].reverse().map((e, k) => (
              <li key={k} className={e.level}>
                <span className="muted">{new Date(e.t).toLocaleTimeString()}</span> {e.text}
              </li>
            ))}
          </ol>
        )}
        {tab === 'jobs' && (
          <div>
            <p className="muted small">
              {getPool().size} engine{getPool().size === 1 ? '' : 's'} · {getPool().version}{' '}
              {jobs.length > 0 && <button onClick={cancelAll}>Cancel all</button>}
            </p>
            <ul className="wb-jobs" data-testid="jobs">
              {jobs.length === 0 && <li className="muted">No jobs running.</li>}
              {jobs.map((j) => (
                <li key={j.id}>
                  <strong>{j.name}</strong> <span className="muted">{j.priority}</span> {j.state}{' '}
                  {j.progress && (
                    <span className="muted">
                      {j.progress.done}/{j.progress.total} instances{' '}
                    </span>
                  )}
                  <button onClick={() => cancelJob(j.id)} aria-label={`Cancel ${j.name}`}>
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
