// Shrinking a failing instance (M20): from a test's failing row, core's
// `shrinkInstance` looks for the smallest instance that still fails the same
// way, within the test's family by default. The panel shows its progress, can
// cancel it, and offers the result to the reduction viewer or as an
// `instance` block.
import { create } from 'zustand';
import {
  failureLabel,
  shrinkInstance,
  type InstanceRow,
  type ShrinkProgress,
  type ShrinkResult,
  type Test,
} from '@gadgetlab/core';
import { saveAsInstance, showInViewer } from './canvas/viewer';
import { engineFor, log, useWb } from './store';

interface ShrinkRun {
  /** The row it started from. */
  index: number;
  within: 'family' | 'any';
  progress?: ShrinkProgress;
  result?: ShrinkResult;
  controller?: AbortController;
}

const useShrink = create<{ runs: Record<string, ShrinkRun> }>(() => ({ runs: {} }));

function setRun(test: string, run: ShrinkRun | undefined) {
  useShrink.setState((s) => {
    const runs = { ...s.runs };
    if (run) runs[test] = run;
    else delete runs[test];
    return { runs };
  });
}

/** Starts shrinking a failing row of a test. */
export async function startShrink(test: Test, row: InstanceRow, within: 'family' | 'any') {
  const { project, limits } = useWb.getState();
  const controller = new AbortController();
  setRun(test.name, { index: row.index, within, controller });
  let last = 0;
  const result = await shrinkInstance(project, test, row.facts, engineFor('explicit'), {
    within,
    limits,
    signal: controller.signal,
    onProgress: (progress) => {
      const now = performance.now();
      if (now - last < 150) return;
      last = now;
      setRun(test.name, { index: row.index, within, controller, progress });
    },
  });
  setRun(test.name, { index: row.index, within, result });
  log(`Shrinking instance ${row.index + 1} of ${test.name}: ${result.status} (${result.message})`);
}

/** The test's input instances may come from instance blocks: then only `any` makes sense. */
function hasGenerator(test: Test): boolean {
  return !test.instancesFrom && test.subs.some((s) => s.name === 'instances');
}

export function ShrinkPanel({
  test,
  reduction,
  source,
  rows,
}: {
  test: Test;
  /** Absent for a test on a problem. */
  reduction?: string;
  source: string;
  rows: InstanceRow[];
}) {
  const run = useShrink((s) => s.runs[test.name]);
  const failing = rows.filter((r) => r.outcome === 'fail');
  if (!run && failing.length === 0) return null;
  const smallest = [...failing].sort(
    (a, b) => a.facts.length - b.facts.length || a.index - b.index,
  )[0];
  const generator = hasGenerator(test);
  const running = run && !run.result;
  const r = run?.result;
  return (
    <section className="wb-section" aria-label="Shrink a failure" data-testid="shrink-panel">
      <h3>Smallest failure</h3>
      {!run && smallest && (
        <>
          <p className="small muted">
            The smallest failing instance is number {smallest.index + 1}, with{' '}
            {smallest.facts.length} facts. Shrinking looks for a smaller one that fails the same way
            {generator ? ', staying in the test’s family' : ''}.
          </p>
          <div className="row">
            <button
              onClick={() => void startShrink(test, smallest, generator ? 'family' : 'any')}
              data-testid="shrink-smallest"
            >
              Shrink instance {smallest.index + 1}
            </button>
            {generator && (
              <button
                className="link small"
                onClick={() => void startShrink(test, smallest, 'any')}
                title="Also try instances that the test's generator never makes, such as a clause with fewer literals"
              >
                allow any instance
              </button>
            )}
          </div>
        </>
      )}
      {running && (
        <div className="row small" data-testid="shrink-progress" aria-live="polite">
          <span>
            Shrinking instance {run.index + 1}
            {run.progress
              ? `: ${run.progress.tried} tried, now ${run.progress.facts} facts and ${run.progress.elements} elements (${run.progress.step})`
              : '…'}
          </span>
          <button className="small" onClick={() => run.controller?.abort()}>
            Cancel
          </button>
        </div>
      )}
      {r && (
        <div className="small" data-testid="shrink-result">
          <p className={r.status === 'shrunk' ? 'v-true' : r.status === 'error' ? 'v-false' : ''}>
            {r.status === 'shrunk'
              ? 'Shrunk'
              : r.status === 'minimal'
                ? 'Already small'
                : r.status === 'unknown'
                  ? 'Stopped'
                  : 'Cannot shrink'}
            : <span data-testid="shrink-message">{r.message}</span>
          </p>
          {r.status !== 'error' && (
            <>
              <p>
                <code data-testid="shrink-facts">{r.facts.map((f) => `${f}.`).join(' ')}</code>
              </p>
              <div className="row">
                {reduction && r.row && (
                  <button
                    onClick={() =>
                      showInViewer(
                        test.name,
                        reduction,
                        r.facts,
                        `shrunk instance ${run.index + 1} of ${test.name}`,
                        r.row!.failures.find((f) => f.input && f.kind !== 'dependency'),
                      )
                    }
                    data-testid="shrink-view"
                  >
                    View
                  </button>
                )}
                <button
                  onClick={() =>
                    saveAsInstance(
                      test.name,
                      source,
                      r.facts,
                      `${test.name}_shrunk`,
                      `shrunk counterexample of test ${test.name}: ${r.kind ? failureLabel(r.kind) : 'failure'}`,
                    )
                  }
                  data-testid="shrink-save"
                >
                  Save as instance
                </button>
                {r.within === 'family' && r.status !== 'shrunk' && (
                  <button
                    className="link small"
                    onClick={() => {
                      const row = rows.find((x) => x.index === run.index);
                      if (row) void startShrink(test, row, 'any');
                    }}
                  >
                    try any instance
                  </button>
                )}
                <button className="link small" onClick={() => setRun(test.name, undefined)}>
                  close
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** Starts shrinking from a row's actions. */
export function shrinkRow(test: Test, row: InstanceRow) {
  void startShrink(test, row, hasGenerator(test) ? 'family' : 'any');
}
