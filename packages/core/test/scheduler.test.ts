import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { AspEngine, SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  activeChecks,
  CheckScheduler,
  MemoryCache,
  parseProject,
  RelationCache,
  assembleGadget,
  getBlock,
  type ObjectReport,
  type SchedulerSnapshot,
} from '../src/index';
import { exampleText } from './helpers';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

const TEXT = exampleText('sat3_to_col3');
const project = () => parseProject(TEXT, 'sat3_to_col3.gdg');

function status(s: SchedulerSnapshot, name: string) {
  return s.objects.find((o) => o.name === name)!;
}

/**
 * An engine whose calls wait until released (or aborted). Each call records
 * which gadget it was for, from the `% gadget` marker the test adds.
 */
function gatedEngine() {
  const calls: { req: SolveRequest; release: (r?: Partial<SolveResult>) => void }[] = [];
  const e: AspEngine = {
    version: 'gated',
    solve(req, signal) {
      return new Promise<SolveResult>((resolve) => {
        const base: SolveResult = {
          status: 'sat',
          models: [[]],
          exhausted: true,
          diagnostics: [],
          stats: { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 },
        };
        const release = (r: Partial<SolveResult> = {}) => resolve({ ...base, ...r });
        signal?.addEventListener('abort', () => release({ status: 'unknown', models: [] }));
        calls.push({ req, release });
      });
    },
  };
  return { engine: e, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('activeChecks', () => {
  it('is a gadget with its properties and contracts', () => {
    const p = project();
    expect(activeChecks(p, 'or2')).toEqual(['or2', 'or2_iff', 'or2_spec']);
    expect(activeChecks(p, 'or2_iff')).toEqual(['or2', 'or2_iff', 'or2_spec']);
    expect(activeChecks(p, 'nope')).toEqual([]);
  });
});

describe('CheckScheduler with clingo', () => {
  it('never runs a test automatically, and streams its progress when it is run', async () => {
    const text = readFileSync(new URL('./fixtures/budget.gdg', import.meta.url), 'utf8');
    const p = parseProject(text, 'budget.gdg');
    const progress: number[] = [];
    // each snapshot's rows array is its own: one that grew is a new array, so that a UI
    // memoising on it sees the change
    const arrays: { rows: unknown[]; length: number }[] = [];
    const s = new CheckScheduler({
      engine,
      onChange: () => {
        const st = s.snapshot().objects.find((o) => o.name === 'all');
        if (st?.progress) {
          progress.push(st.progress.rows.length);
          arrays.push({ rows: st.progress.rows, length: st.progress.rows.length });
        }
      },
    });
    await s.update(p);
    expect(activeChecks(p, 'all')).toEqual(['all']);
    await s.run(activeChecks(p, 'all'), 'interactive');
    expect(status(s.snapshot(), 'all').status).toBe('stale');
    expect(status(s.snapshot(), 'pick_to_cover')).toMatchObject({ status: 'ok', current: true });

    await s.run(['all'], 'explicit');
    const done = status(s.snapshot(), 'all');
    expect(done.status).toBe('tested');
    expect(done.report!.test!.summary.instances).toBe(32);
    expect(done.progress).toBeUndefined();
    expect(progress.length).toBeGreaterThan(0);
    expect(Math.max(...progress)).toBeLessThanOrEqual(32);
    for (const a of arrays) expect(a.rows.length).toBe(a.length);

    // an edit to a placed gadget makes the test stale
    await s.update(
      parseProject(text.replace('facts { node(p). }', 'facts { node(p). node(q). }'), 'budget.gdg'),
    );
    expect(status(s.snapshot(), 'all').status).toBe('stale');
  });

  it('runs the active checks, and leaves everything else stale', async () => {
    const s = new CheckScheduler({ engine });
    await s.update(project());
    let snap = s.snapshot();
    expect(status(snap, 'or2').status).toBe('stale');
    expect(status(snap, 'or2').note).toBe('not run yet');
    expect(status(snap, 'clause3').status).toBe('stale');
    expect(status(snap, 'small').status).toBe('stale');
    expect(status(snap, 'sat3_to_col3').status).toBe('ok');

    await s.run(activeChecks(project(), 'or2'), 'interactive');
    snap = s.snapshot();
    expect(status(snap, 'or2').status).toBe('ok');
    expect(status(snap, 'or2').report!.relation!.rows).toHaveLength(21);
    expect(status(snap, 'or2_iff').status).toBe('verified');
    expect(status(snap, 'or2_spec').status).toBe('verified');
    expect(status(snap, 'varg').status).toBe('stale');
    expect(snap.jobs).toEqual([]);
  });

  it('marks results stale by fingerprint after an edit, and recomputes', async () => {
    const s = new CheckScheduler({ engine });
    await s.update(project());
    // everything but the tests: `small` takes a minute
    await s.run(
      s
        .snapshot()
        .objects.map((o) => o.name)
        .filter((n) => n !== 'small' && n !== 'tiny'),
      'explicit',
    );
    expect(status(s.snapshot(), 'varg_bool').status).toBe('verified');

    await s.update(parseProject(TEXT.replace('edge(x,y). ', ''), 'sat3_to_col3.gdg'));
    const snap = s.snapshot();
    expect(status(snap, 'or2').status).toBe('stale');
    expect(status(snap, 'or2').current).toBe(false);
    expect(status(snap, 'or2').report!.relation!.rows).toHaveLength(21); // the old result
    expect(status(snap, 'varg_bool').status).toBe('verified'); // untouched

    await s.run(['or2'], 'interactive');
    expect(status(s.snapshot(), 'or2').report!.relation!.rows).not.toHaveLength(21);
  });

  it('takes unchanged checks from the result cache', async () => {
    const cache = new MemoryCache<ObjectReport>();
    const a = new CheckScheduler({ engine, cache });
    await a.update(project());
    await a.run(['or2', 'or2_iff'], 'explicit');
    const b = new CheckScheduler({ engine, cache });
    await b.update(project());
    const snap = b.snapshot();
    expect(status(snap, 'or2_iff').status).toBe('verified');
    expect(status(snap, 'or2_iff').report!.cached).toBe(true);
  });

  it('reports lint errors and blocks the objects they affect', async () => {
    const s = new CheckScheduler({ engine });
    await s.update(parseProject(TEXT.replace('edge(x,y).', 'edgy(x,y).'), 'p.gdg'));
    const snap = s.snapshot();
    expect(snap.diagnostics.some((d) => d.code === 'L05')).toBe(true);
    expect(status(snap, 'or2').status).toBe('blocked');
    expect(status(snap, 'or2_iff').status).toBe('blocked');
  });

  it('shows clingo diagnostics of current results', async () => {
    const s = new CheckScheduler({ engine });
    await s.update(parseProject(TEXT.replace('edge(x,y).', 'edge(x,Y) :- node(x).'), 'p.gdg'));
    await s.run(['or2'], 'explicit');
    const snap = s.snapshot();
    expect(status(snap, 'or2').status).toBe('error');
    expect(snap.diagnostics.some((d) => d.source === 'clingo' && d.block === 'or2')).toBe(true);
  });
});

describe('CheckScheduler queueing', () => {
  it('runs higher priorities first', async () => {
    const g = gatedEngine();
    const s = new CheckScheduler({ engine: g.engine, concurrency: 1 });
    await s.update(project());
    const all = [s.run(['palette'], 'background'), s.run(['varg'], 'background')];
    await tick();
    const fast = s.run(['or2'], 'interactive');
    await tick();
    expect(s.snapshot().jobs.map((j) => [j.name, j.state])).toEqual([
      ['palette', 'running'],
      ['varg', 'queued'],
      ['or2', 'queued'],
    ]);
    g.calls[0]!.release();
    await tick();
    expect(s.snapshot().jobs.find((j) => j.state === 'running')!.name).toBe('or2');
    g.calls[1]!.release();
    await fast;
    await tick();
    g.calls[2]!.release();
    await Promise.all(all);
  });

  it('stops interactive jobs at the budget and leaves them stale', async () => {
    const g = gatedEngine();
    const s = new CheckScheduler({ engine: g.engine, limits: { autoCheckBudgetMs: 20 } });
    await s.update(project());
    await s.run(['or2'], 'interactive');
    let o = status(s.snapshot(), 'or2');
    expect(o.status).toBe('stale');
    expect(o.note).toMatch(/budget/);
    // not retried automatically
    await s.run(['or2'], 'interactive');
    expect(g.calls).toHaveLength(1);
    // an explicit run has no budget
    const explicit = s.run(['or2'], 'explicit');
    await tick();
    await tick();
    g.calls[1]!.release();
    await explicit;
    o = status(s.snapshot(), 'or2');
    expect(o.status).toBe('ok');
  });

  it('cancels jobs whose inputs change, and keeps the others', async () => {
    const g = gatedEngine();
    const s = new CheckScheduler({ engine: g.engine, concurrency: 1 });
    await s.update(project());
    const done = s.run(['or2', 'varg'], 'explicit');
    await tick();
    await s.update(parseProject(TEXT.replace('edge(x,y). ', ''), 'p.gdg'));
    expect(s.snapshot().jobs.map((j) => j.name)).toEqual(['varg']);
    await tick();
    g.calls[1]!.release();
    await done;
    expect(status(s.snapshot(), 'varg').status).toBe('ok');
    expect(status(s.snapshot(), 'or2').status).toBe('stale');
  });

  it('cancels a job on request', async () => {
    const g = gatedEngine();
    const s = new CheckScheduler({ engine: g.engine });
    await s.update(project());
    const done = s.run(['or2'], 'explicit');
    await tick();
    s.cancel(s.snapshot().jobs[0]!.id);
    await done;
    const o = status(s.snapshot(), 'or2');
    expect(o.status).toBe('stale');
    expect(o.note).toBe('cancelled');
  });

  it('passes the priority to the engine', async () => {
    const seen: string[] = [];
    const s = new CheckScheduler({
      engine: (p) => ({
        version: 'x',
        solve: async () => {
          seen.push(p);
          return {
            status: 'sat',
            models: [[]],
            exhausted: true,
            diagnostics: [],
            stats: { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 },
          };
        },
      }),
    });
    await s.update(project());
    await s.run(['or2'], 'interactive');
    await s.run(['varg'], 'background');
    expect(seen).toEqual(['interactive', 'background']);
  });
});

describe('RelationCache sharing', () => {
  it('recomputes for a caller when another caller cancelled the shared run', async () => {
    const g = gatedEngine();
    const p = project();
    const or2 = getBlock(p, 'or2', 'gadget')!;
    const program = assembleGadget(p, or2);
    const cache = new RelationCache();
    const a = new AbortController();
    const first = cache.get(program, ['a'], 'or2', g.engine, { signal: a.signal });
    const second = cache.get(program, ['a'], 'or2', g.engine, {});
    await tick();
    expect(g.calls).toHaveLength(1);
    a.abort();
    expect((await first).reason).toBe('cancelled');
    await tick();
    expect(g.calls).toHaveLength(2);
    g.calls[1]!.release();
    expect((await second).status).toBe('ok');
  });
});
