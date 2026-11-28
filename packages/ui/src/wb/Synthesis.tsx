// A synthesis block's panel (M17): Run starts the search, which streams its
// progress (the size being tried, candidates, learned constraints) and can be
// cancelled; the result shows the gadget found with its relation, and Insert
// gadget writes it into the project, where the ordinary checks verify it.
// The search is core's `synthesise`; results are kept by fingerprint, so an
// unchanged search is not run again.
import { create } from 'zustand';
import {
  synthesise,
  synthesisFingerprint,
  type Synthesis,
  type SynthProgress,
  type SynthResult,
} from '@gadgetlab/core';
import { CodeView } from './CodeView';
import { getStoredSynthesis, storeSynthesis } from './persist';
import { HelpIcon } from './Results';
import { engineFor, getEditorBridge, log, openTab, reparseNow, useWb } from './store';

interface Run {
  fingerprint: string;
  progress?: SynthProgress;
  result?: SynthResult;
  controller?: AbortController;
}

const useSynth = create<{ runs: Record<string, Run> }>(() => ({ runs: {} }));
const cache = new Map<string, SynthResult>();

function setRun(name: string, run: Run) {
  useSynth.setState((s) => ({ runs: { ...s.runs, [name]: run } }));
}

async function start(block: Synthesis) {
  const { project, limits } = useWb.getState();
  const engine = engineFor('explicit');
  const fingerprint = await synthesisFingerprint(project, block, engine.version, limits);
  // M24: results are kept across sessions too
  const hit = cache.get(fingerprint) ?? (await getStoredSynthesis(fingerprint));
  if (hit) {
    cache.set(fingerprint, hit);
    setRun(block.name, { fingerprint, result: hit });
    return;
  }
  const controller = new AbortController();
  setRun(block.name, { fingerprint, controller });
  let last = 0;
  const result = await synthesise(project, block, engine, {
    limits,
    signal: controller.signal,
    onProgress: (progress) => {
      const now = performance.now();
      if (now - last < 150) return;
      last = now;
      setRun(block.name, { fingerprint, controller, progress });
    },
  });
  if (result.status === 'found' || result.status === 'none') {
    cache.set(fingerprint, result);
    void storeSynthesis(fingerprint, result);
  }
  setRun(block.name, { fingerprint, result });
  log(`Synthesis ${block.name}: ${result.status} (${result.message})`);
}

function insert(block: Synthesis, text: string, name: string) {
  const { project } = useWb.getState();
  const file = block.file;
  if (block.readOnly || file !== project.files[0]) {
    log(`Cannot insert after ${block.name}: it comes from an included file`, 'error');
    return;
  }
  // after the synthesis block and the properties and contracts on it
  const targets = project.blocks.filter(
    (b) =>
      (b.kind === 'property' || b.kind === 'contract') &&
      b.gadget.name === block.name &&
      b.file === file,
  );
  const end = Math.max(block.span.end, ...targets.map((t) => t.span.end));
  getEditorBridge()?.insert(end, `\n\n${text.trimEnd()}`);
  void reparseNow().then(() => openTab(name, true));
  log(`Inserted gadget ${name}`);
}

export function SynthesisPanel({ block }: { block: Synthesis }) {
  const project = useWb((s) => s.project);
  const run = useSynth((s) => s.runs[block.name]);
  const targets = project.blocks.filter(
    (b) => (b.kind === 'property' || b.kind === 'contract') && b.gadget.name === block.name,
  );
  const running = run !== undefined && !run.result;
  const r = run?.result;
  const name = `${block.name}_found`;
  const taken = project.byName.has(name);
  return (
    <>
      <h2 className="wb-results-title">
        {block.name} <span className="muted small">synthesis over {block.problem.name}</span>{' '}
        <HelpIcon page="guide/synthesis" />
      </h2>
      <p className="small muted">
        Search:{' '}
        {block.inner.min === block.inner.max
          ? block.inner.min
          : `${block.inner.min} to ${block.inner.max}`}{' '}
        inner elements, up to {block.maxFacts} added facts of{' '}
        {block.use.map((u) => u.name).join(', ') || 'no predicate'}; minimise{' '}
        {block.order.join(', then ')}. Target:{' '}
        {targets.length
          ? targets.map((t) => t.name).join(', ')
          : 'none yet: write a property or contract on it'}
        .
      </p>
      <div className="row">
        <button
          className="primary"
          onClick={() => void start(block)}
          disabled={running || targets.length === 0}
          data-testid="run-synthesis"
        >
          {running ? 'Searching…' : r ? 'Run again' : 'Run'}
        </button>
        {running && run.controller && (
          <button onClick={() => run.controller!.abort()} data-testid="cancel-synthesis">
            Cancel
          </button>
        )}
      </div>
      {running && (
        <p className="small" data-testid="synthesis-progress" aria-live="polite">
          {run.progress
            ? `Trying ${run.progress.inner} inner elements and ${run.progress.facts} added facts: ${run.progress.candidates} candidates, ${run.progress.learned} learned constraints, ${run.progress.solverCalls} solver calls`
            : 'Starting…'}
        </p>
      )}
      {r && (
        <section className="wb-section" aria-label="Result" data-testid="synthesis-result">
          <p
            className={`small ${r.status === 'found' ? 'v-true' : r.status === 'none' ? '' : 'v-false'}`}
            data-testid="synthesis-message"
          >
            {r.status === 'found'
              ? 'Found'
              : r.status === 'none'
                ? 'None'
                : r.status === 'unknown'
                  ? 'Unknown'
                  : 'Error'}
            : {r.message}
          </p>
          <p className="small muted">
            {r.stats.candidates} candidates, {r.stats.learned} learned constraints,{' '}
            {r.stats.solverCalls} solver calls, {(r.timeMs / 1000).toFixed(1)} s
            {r.mode === 'enumeration'
              ? '; the encoding could not be copied into the search, so candidates were tried one at a time'
              : ''}
          </p>
          {r.gadget && (
            <>
              <CodeView text={r.gadget.text} label="The gadget found" />
              <h3>Its relation ({r.gadget.relation.length} rows)</h3>
              <ul className="small synth-rows" data-testid="synthesis-relation">
                {r.gadget.relation.map((row) => (
                  <li key={row.join(' ')}>
                    <code>{row.join(' ') || 'empty'}</code>
                  </li>
                ))}
              </ul>
              <button
                onClick={() => insert(block, r.gadget!.text, name)}
                disabled={taken}
                data-testid="insert-gadget"
                title={
                  taken
                    ? `The project already has a block named ${name}`
                    : 'Insert the gadget into the project'
                }
              >
                {taken ? `${name} is in the project` : 'Insert gadget'}
              </button>
            </>
          )}
        </section>
      )}
    </>
  );
}
