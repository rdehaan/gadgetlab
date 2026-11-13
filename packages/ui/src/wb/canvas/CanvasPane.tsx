// The canvas half of a tab (spec §8): the graph canvas or the fact table of
// the active concrete gadget or instance, with the banner that tells when the
// canvas shows its last good state (rule 7).
import { getBlock, isFactBlock } from '@gadgetlab/core';
import { useWb } from '../store';
import { GraphCanvas } from './Canvas';
import { FactTable } from './FactTable';
import { setMessage, setMode, useCanvas } from './state';

/** True if the active object has a canvas. */
export function useHasCanvas(): boolean {
  return useWb((s) => isFactBlock(s.active ? s.project.byName.get(s.active) : undefined));
}

export function CanvasPane() {
  const project = useWb((s) => s.project);
  const active = useWb((s) => s.active);
  const fileName = useWb((s) => s.fileName);
  const mode = useCanvas((s) => s.mode);
  const ground = useCanvas((s) => s.ground);
  const message = useCanvas((s) => s.message);
  const b = active ? project.byName.get(active) : undefined;
  if (!isFactBlock(b)) return null;
  const problem = getBlock(project, b.problem.name, 'problem');
  const ready = ground?.block === b.name;
  const included = b.readOnly || b.file.name !== fileName;
  const editable = ready && !ground.stale && !included;
  const stats = ready ? ground.result : undefined;

  return (
    <section className="cp" aria-label="Canvas" data-testid="canvas-pane">
      <div className="cp-head">
        <div className="cp-switch" role="tablist" aria-label="View">
          <button
            role="tab"
            aria-selected={mode === 'graph'}
            className={mode === 'graph' ? 'on' : ''}
            onClick={() => setMode('graph')}
            data-testid="mode-graph"
          >
            Graph
          </button>
          <button
            role="tab"
            aria-selected={mode === 'table'}
            className={mode === 'table' ? 'on' : ''}
            onClick={() => setMode('table')}
            data-testid="mode-table"
          >
            Facts
          </button>
        </div>
        <span className="muted small">
          {b.kind} <code>{b.name}</code>
          {ready && (
            <span data-testid="fact-count">
              {' '}
              · {ground.facts.length} fact{ground.facts.length === 1 ? '' : 's'}
            </span>
          )}
          {stats?.viaSolver ? ' · grounded by clingo' : ''}
          {included ? ' · read-only (included file)' : ''}
        </span>
      </div>
      {ready && ground.stale && (
        <p className="wb-banner small" data-testid="canvas-stale">
          {ground.stale} The canvas shows its last good state and cannot be edited until the text is
          fixed.
        </p>
      )}
      {message && (
        <p className="wb-banner small" data-testid="canvas-message">
          {message}{' '}
          <button className="link" onClick={() => setMessage(null)}>
            Dismiss
          </button>
        </p>
      )}
      {!problem ? (
        <p className="muted cp-none">
          Problem <code>{b.problem.name}</code> is not defined.
        </p>
      ) : !ready ? (
        <p className="muted cp-none">Reading the facts…</p>
      ) : mode === 'graph' ? (
        <GraphCanvas
          key={b.name}
          block={b}
          problem={problem}
          facts={ground.facts}
          editable={editable}
        />
      ) : (
        <FactTable
          key={b.name}
          block={b}
          problem={problem}
          facts={ground.facts}
          editable={editable}
        />
      )}
    </section>
  );
}
