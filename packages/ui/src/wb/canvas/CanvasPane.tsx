// The canvas half of a tab (spec §8): the graph canvas or the fact table of
// the active concrete gadget or instance, with the banner that tells when the
// canvas shows its last good state (rule 7).
import { lazy, Suspense } from 'react';
import { getBlock, implementationOf, isFactBlock, viewOf, type Gadget } from '@gadgetlab/core';
import { useWb } from '../store';
import { GraphCanvas } from './Canvas';
import { CompositeCanvas, StubBox } from './CompositeCanvas';
import { FactTable } from './FactTable';
import { FormulaView } from './FormulaView';
import { GridView } from './GridView';
// the viewer is only needed once a reduction or a test is opened
const ReductionViewer = lazy(() =>
  import('./ReductionViewer').then((m) => ({ default: m.ReductionViewer })),
);
import { navigateTo, setCompMode, setMessage, setMode, useCanvas } from './state';

/** True if the active object has a canvas: a concrete gadget, an instance, a composite or a stub. */
export function useHasCanvas(): boolean {
  return useWb((s) => {
    const b = s.active ? s.project.byName.get(s.active) : undefined;
    return (
      b?.kind === 'gadget' ||
      b?.kind === 'instance' ||
      b?.kind === 'reduction' ||
      b?.kind === 'test'
    );
  });
}

/** The nesting path of boxes opened to reach the active tab (spec §8). */
function Breadcrumb() {
  const nav = useCanvas((s) => s.nav);
  const active = useWb((s) => s.active);
  if (!nav.length) return null;
  return (
    <nav className="cp-crumbs small" aria-label="Nesting path" data-testid="breadcrumb">
      {nav.map((step, k) => (
        <span key={k}>
          <button className="link" onClick={() => navigateTo(k)} data-testid={`crumb-${k}`}>
            {step.composite}
          </button>
          {' › '}
          <span className="muted">{step.inst}</span>
          {' › '}
        </span>
      ))}
      <strong>{active}</strong>
    </nav>
  );
}

function Banner() {
  const message = useCanvas((s) => s.message);
  if (!message) return null;
  return (
    <p className="wb-banner small" data-testid="canvas-message">
      {message}{' '}
      <button className="link" onClick={() => setMessage(null)}>
        Dismiss
      </button>
    </p>
  );
}

/** The canvas of a composite: its boxes, or its flattened structure (read-only). */
function CompositePane({ g }: { g: Gadget }) {
  const project = useWb((s) => s.project);
  const fileName = useWb((s) => s.fileName);
  const compMode = useCanvas((s) => s.compMode);
  const comp = useCanvas((s) => s.comp);
  const flat = useCanvas((s) => s.flat);
  const problem = getBlock(project, g.problem.name, 'problem');
  const included = g.readOnly || g.file.name !== fileName;
  const ready = comp?.block === g.name;
  const gadgets = project.blocks
    .filter((x) => x.kind === 'gadget' && x.problem.name === g.problem.name && x.name !== g.name)
    .map((x) => x.name);
  return (
    <section className="cp" aria-label="Canvas" data-testid="canvas-pane">
      <Breadcrumb />
      <div className="cp-head">
        <div className="cp-switch" role="tablist" aria-label="View">
          <button
            role="tab"
            aria-selected={compMode === 'boxes'}
            className={compMode === 'boxes' ? 'on' : ''}
            onClick={() => setCompMode('boxes')}
            data-testid="mode-boxes"
          >
            Boxes
          </button>
          <button
            role="tab"
            aria-selected={compMode === 'flat'}
            className={compMode === 'flat' ? 'on' : ''}
            onClick={() => setCompMode('flat')}
            data-testid="mode-flat"
          >
            Flattened
          </button>
        </div>
        <span className="muted small">
          composite <code>{g.name}</code>
          {ready && comp.result.status === 'ok' && (
            <span data-testid="box-count">
              {' '}
              · {comp.result.view.boxes.length} instance
              {comp.result.view.boxes.length === 1 ? '' : 's'}
            </span>
          )}
          {compMode === 'flat' ? ' · read-only' : ''}
          {included ? ' · read-only (included file)' : ''}
        </span>
      </div>
      {ready && comp.stale && (
        <p className="wb-banner small" data-testid="canvas-stale">
          {comp.stale} The canvas shows its last good state and cannot be edited until the text is
          fixed.
        </p>
      )}
      <Banner />
      {!problem ? (
        <p className="muted cp-none">
          Problem <code>{g.problem.name}</code> is not defined.
        </p>
      ) : compMode === 'flat' ? (
        flat?.block !== g.name ? (
          <p className="muted cp-none">Flattening…</p>
        ) : flat.result.status !== 'ok' ? (
          <p className="muted cp-none" data-testid="flat-unavailable">
            No flattened view: {flat.result.message}
          </p>
        ) : (
          <GraphCanvas
            key={`${g.name}#flat`}
            block={g}
            problem={problem}
            facts={flat.result.facts}
            editable={false}
            groups={flat.result.provenance}
          />
        )
      ) : !ready ? (
        <p className="muted cp-none">Reading the parts…</p>
      ) : comp.result.status !== 'ok' ? (
        <p className="muted cp-none" data-testid="parts-error">
          The parts cannot be read: {comp.result.message}
        </p>
      ) : (
        <CompositeCanvas
          key={g.name}
          g={g}
          view={comp.result.view}
          editable={!comp.stale && !included}
          gadgets={gadgets}
        />
      )}
    </section>
  );
}

export function CanvasPane() {
  const project = useWb((s) => s.project);
  const active = useWb((s) => s.active);
  const fileName = useWb((s) => s.fileName);
  const mode = useCanvas((s) => s.mode);
  const ground = useCanvas((s) => s.ground);
  const message = useCanvas((s) => s.message);
  const b = active ? project.byName.get(active) : undefined;
  if (b?.kind === 'gadget' && b.variant === 'composite') return <CompositePane g={b} />;
  if (b?.kind === 'gadget' && b.variant === 'stub')
    return (
      <section className="cp" aria-label="Canvas" data-testid="canvas-pane">
        <Breadcrumb />
        <StubBox g={b} implementedBy={implementationOf(project, b.name)?.gadget.name} />
      </section>
    );
  if (b?.kind === 'reduction')
    return (
      <Suspense fallback={<p className="muted small">Loading…</p>}>
        <ReductionViewer tab={b.name} red={b} />
      </Suspense>
    );
  if (b?.kind === 'test') {
    const red = getBlock(project, b.reduction.name, 'reduction');
    return red ? (
      <Suspense fallback={<p className="muted small">Loading…</p>}>
        <ReductionViewer tab={b.name} red={red} />
      </Suspense>
    ) : null;
  }
  if (!isFactBlock(b)) return null;
  const problem = getBlock(project, b.problem.name, 'problem');
  const ready = ground?.block === b.name;
  const included = b.readOnly || b.file.name !== fileName;
  const editable = ready && !ground.stale && !included;
  const stats = ready ? ground.result : undefined;
  // the formula view (M15) is offered when the problem's view declares one
  const formula = problem ? viewOf(problem).formula : undefined;
  const grid = problem ? viewOf(problem).grid : undefined;
  const shown =
    mode === 'auto'
      ? formula
        ? 'formula'
        : grid
          ? 'grid'
          : 'graph'
      : (mode === 'formula' && !formula) || (mode === 'grid' && !grid)
        ? 'graph'
        : mode;

  return (
    <section className="cp" aria-label="Canvas" data-testid="canvas-pane">
      <Breadcrumb />
      <div className="cp-head">
        <div className="cp-switch" role="tablist" aria-label="View">
          {formula && (
            <button
              role="tab"
              aria-selected={shown === 'formula'}
              className={shown === 'formula' ? 'on' : ''}
              onClick={() => setMode('formula')}
              data-testid="mode-formula"
            >
              Formula
            </button>
          )}
          {grid && (
            <button
              role="tab"
              aria-selected={shown === 'grid'}
              className={shown === 'grid' ? 'on' : ''}
              onClick={() => setMode('grid')}
              data-testid="mode-grid"
            >
              Grid
            </button>
          )}
          <button
            role="tab"
            aria-selected={shown === 'graph'}
            className={shown === 'graph' ? 'on' : ''}
            onClick={() => setMode('graph')}
            data-testid="mode-graph"
          >
            Graph
          </button>
          <button
            role="tab"
            aria-selected={shown === 'table'}
            className={shown === 'table' ? 'on' : ''}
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
      ) : shown === 'formula' && formula ? (
        <FormulaView
          key={b.name}
          block={b}
          problem={problem}
          facts={ground.facts}
          editable={editable}
          spec={formula}
        />
      ) : shown === 'grid' && grid ? (
        <GridView key={b.name} block={b} problem={problem} facts={ground.facts} spec={grid} />
      ) : shown === 'graph' ? (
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
