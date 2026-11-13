import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SolveRequest, TrackedResult } from '@gadgetlab/engine';
import { formatReport, measureOverhead } from '@gadgetlab/engine';
import { createWebEngine, createWebPool, getPool } from './engine';

const EXAMPLES: Record<string, string> = {
  'Subsets of {a, b, c}': '{ a; b; c }.',
  '3-colouring of a triangle': [
    'node(1..3). edge(1,2). edge(2,3). edge(1,3).',
    'color(r;g;b).',
    '1 { col(N,C) : color(C) } 1 :- node(N).',
    ':- edge(X,Y), col(X,C), col(Y,C).',
    '#show col/2.',
  ].join('\n'),
  'Pigeonhole 9 (about a second, unsat)': pigeonhole(9),
  'Pigeonhole 12 (very long; try Cancel)': pigeonhole(12),
  'Syntax error': 'a :- b.\nfoo(X :- .',
};

function pigeonhole(h: number): string {
  return [
    `% ${h + 1} pigeons, ${h} holes: unsatisfiable, and hard for clingo`,
    `p(1..${h + 1}). h(1..${h}).`,
    '1 { in(P,H) : h(H) } 1 :- p(P).',
    ':- in(P,H), in(Q,H), P < Q.',
  ].join('\n');
}

interface Run extends TrackedResult {
  id: number;
  label: string;
}

/** Parses `n=3, m=2` into constants; throws on malformed input. */
function parseConsts(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const m = /^([a-z_][A-Za-z0-9_']*)=(-?\d+)$/.exec(part);
    if (!m) throw new Error(`Constant "${part}" is not of the form name=integer.`);
    out[m[1]!] = Number(m[2]);
  }
  return out;
}

function usePoolStatus() {
  const pool = getPool();
  // a string snapshot: equal strings compare equal, so React re-renders only on change
  return useSyncExternalStore(
    (cb) => pool.subscribe(cb),
    () => `${pool.busyCount}/${pool.size}/${pool.queuedCount}/${pool.restarts}`,
  );
}

export function Playground() {
  const pool = getPool();
  const [program, setProgram] = useState(EXAMPLES['Subsets of {a, b, c}']!);
  const [models, setModels] = useState(0);
  const [enumMode, setEnumMode] = useState<NonNullable<SolveRequest['enumMode']>>('auto');
  const [project, setProject] = useState(false);
  const [consts, setConsts] = useState('');
  const [seed, setSeed] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(60_000);
  const [runs, setRuns] = useState<Run[]>([]);
  const [batch, setBatch] = useState<Run[] | null>(null);
  const [formError, setFormError] = useState('');
  const [overhead, setOverhead] = useState('');
  const [measuring, setMeasuring] = useState(false);
  const [active, setActive] = useState(0);
  const controllers = useRef(new Set<AbortController>());
  const nextId = useRef(1);
  const status = usePoolStatus();
  const [busy, size, queued, restarts] = status.split('/').map(Number);

  useEffect(() => {
    void pool.init();
  }, [pool]);

  function request(): SolveRequest | null {
    try {
      const req: SolveRequest = { program, models, enumMode, project, timeoutMs };
      const c = parseConsts(consts);
      if (Object.keys(c).length) req.consts = c;
      if (seed.trim() !== '') {
        const s = Number(seed);
        if (!Number.isInteger(s) || s < 0)
          throw new Error('The seed must be a non-negative integer.');
        req.randomise = { seed: s };
      }
      setFormError('');
      return req;
    } catch (e) {
      setFormError((e as Error).message);
      return null;
    }
  }

  async function submit(req: SolveRequest, label: string): Promise<Run> {
    const ctrl = new AbortController();
    controllers.current.add(ctrl);
    setActive(controllers.current.size);
    try {
      const t = await pool.submit(req, { signal: ctrl.signal });
      return { ...t, id: nextId.current++, label };
    } finally {
      controllers.current.delete(ctrl);
      setActive(controllers.current.size);
    }
  }

  async function runOnce() {
    const req = request();
    if (!req) return;
    const run = await submit(req, 'Run');
    setRuns((rs) => [run, ...rs].slice(0, 50));
  }

  async function runFour() {
    const req = request();
    if (!req) return;
    setBatch([]);
    const results = await Promise.all([1, 2, 3, 4].map((i) => submit(req, `Concurrent ${i}`)));
    setBatch(results);
    setRuns((rs) => [...results.slice().reverse(), ...rs].slice(0, 50));
  }

  function cancelAll() {
    for (const c of controllers.current) c.abort();
  }

  async function measure() {
    setMeasuring(true);
    setOverhead('Measuring… (about 10 seconds)');
    try {
      const report = await measureOverhead({
        createEngine: createWebEngine,
        createPool: createWebPool,
        poolSize: pool.size,
        calls: 200,
      });
      setOverhead(formatReport(report, `${navigator.userAgent}`));
    } catch (e) {
      setOverhead(`Measurement failed: ${String(e)}`);
    } finally {
      setMeasuring(false);
    }
  }

  return (
    <div className="app">
      <header className="top">
        <h1>
          GadgetLab <span className="sub">ASP playground</span>
        </h1>
        <p className="meta">
          <span data-testid="engine-version">{pool.version}</span>
          <span data-testid="pool-status">
            engines: {busy} busy of {size} · queued {queued} · restarts {restarts}
          </span>
        </p>
      </header>

      <main className="grid">
        <section className="panel" aria-labelledby="program-h">
          <div className="row spread">
            <h2 id="program-h">Program</h2>
            <label>
              Example{' '}
              <select
                aria-label="Example"
                value=""
                onChange={(e) => e.target.value && setProgram(EXAMPLES[e.target.value]!)}
              >
                <option value="">Load an example…</option>
                {Object.keys(EXAMPLES).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          </div>
          <textarea
            aria-label="Program"
            spellCheck={false}
            value={program}
            onChange={(e) => setProgram(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void runOnce();
            }}
          />
          <div className="options">
            <label>
              Models
              <input
                aria-label="Models"
                type="number"
                min={0}
                value={models}
                onChange={(e) => setModels(Math.max(0, Number(e.target.value) || 0))}
              />
              <small>0 = all</small>
            </label>
            <label>
              Mode
              <select
                aria-label="Mode"
                value={enumMode}
                onChange={(e) => setEnumMode(e.target.value as typeof enumMode)}
              >
                <option value="auto">models</option>
                <option value="brave">brave</option>
                <option value="cautious">cautious</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={project}
                onChange={(e) => setProject(e.target.checked)}
              />
              Project
            </label>
            <label>
              Constants
              <input
                aria-label="Constants"
                placeholder="n=3, m=2"
                value={consts}
                onChange={(e) => setConsts(e.target.value)}
              />
            </label>
            <label>
              Seed
              <input
                aria-label="Seed"
                placeholder="off"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
              />
            </label>
            <label>
              Timeout (ms)
              <input
                aria-label="Timeout"
                type="number"
                min={1}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Math.max(1, Number(e.target.value) || 1))}
              />
            </label>
          </div>
          {formError && (
            <p className="error" role="alert">
              {formError}
            </p>
          )}
          <div className="row">
            <button className="primary" onClick={() => void runOnce()} title="Ctrl+Enter">
              Run
            </button>
            <button onClick={cancelAll} disabled={active === 0}>
              Cancel{active > 0 ? ` (${active})` : ''}
            </button>
            <button onClick={() => void runFour()}>Run 4 concurrently</button>
            <button onClick={() => void measure()} disabled={measuring}>
              Measure overhead
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="results-h">
          <h2 id="results-h">Results</h2>
          {batch && <Timeline runs={batch} />}
          {overhead && (
            <pre className="report" data-testid="overhead">
              {overhead}
            </pre>
          )}
          {runs.length === 0 ? (
            <p className="muted">No runs yet. Press Run.</p>
          ) : (
            <ol className="runs" aria-label="Runs">
              {runs.map((r) => (
                <RunView key={r.id} run={r} />
              ))}
            </ol>
          )}
        </section>
      </main>
    </div>
  );
}

function RunView({ run }: { run: Run }) {
  const { result } = run;
  const ms = (run.endedAt - run.startedAt).toFixed(1);
  return (
    <li className="run" data-testid="run" data-status={result.status}>
      <div className="row spread">
        <span>
          <span className={`badge ${result.status}`} data-testid="run-status">
            {result.status}
          </span>{' '}
          <strong>{run.label}</strong>{' '}
          <span className="muted">
            #{run.id} · engine {run.engine < 0 ? '–' : run.engine} · {ms} ms
          </span>
        </span>
        <span className="muted" data-testid="run-models">
          {result.models.length} model{result.models.length === 1 ? '' : 's'}
          {result.status === 'sat' && !result.exhausted ? ' (more exist)' : ''}
        </span>
      </div>
      <p className="muted small">
        ground {result.stats.groundMs.toFixed(1)} ms · solve {result.stats.solveMs.toFixed(1)} ms ·{' '}
        {result.stats.atoms} atoms · {result.stats.rules} rules
      </p>
      {result.diagnostics.length > 0 && (
        <ul className="diags">
          {result.diagnostics.map((d, i) => (
            <li key={i} className={d.severity}>
              {d.line !== undefined ? `line ${d.line}:${d.col}: ` : ''}
              {d.severity}: {d.message}
            </li>
          ))}
        </ul>
      )}
      {result.models.length > 0 && (
        <details open={result.models.length <= 8}>
          <summary>Models</summary>
          <ol className="models">
            {result.models.slice(0, 200).map((m, i) => (
              <li key={i}>
                <code>{m.length ? m.join(' ') : '∅'}</code>
              </li>
            ))}
          </ol>
          {result.models.length > 200 && <p className="muted small">First 200 shown.</p>}
        </details>
      )}
    </li>
  );
}

/** Start and end of each concurrent job, on one time axis. */
function Timeline({ runs }: { runs: Run[] }) {
  if (runs.length === 0) return <p className="muted">Running 4 jobs…</p>;
  const t0 = Math.min(...runs.map((r) => r.queuedAt));
  const t1 = Math.max(...runs.map((r) => r.endedAt));
  const span = Math.max(1, t1 - t0);
  const engines = new Set(runs.map((r) => r.engine)).size;
  return (
    <figure className="timeline" data-testid="timeline" data-engines={engines}>
      <figcaption>
        4 jobs on {engines} engine{engines === 1 ? '' : 's'}, {span.toFixed(0)} ms wall time
      </figcaption>
      {runs.map((r) => (
        <div key={r.id} className="lane">
          <span className="lane-label">engine {r.engine}</span>
          <span className="track">
            <span
              className={`bar ${r.result.status}`}
              data-testid="lane"
              data-start={(r.startedAt - t0).toFixed(1)}
              data-end={(r.endedAt - t0).toFixed(1)}
              style={{
                left: `${((r.startedAt - t0) / span) * 100}%`,
                width: `${Math.max(0.5, ((r.endedAt - r.startedAt) / span) * 100)}%`,
              }}
            />
          </span>
          <span className="lane-time">{(r.endedAt - r.startedAt).toFixed(0)} ms</span>
        </div>
      ))}
    </figure>
  );
}
