// A pool of independent clingo engines (spec §9, "Solver" and "Check scheduler").
//
// Multi-instance spike (milestone 0): clingo-wasm exports one shared client per
// module, but its internal `createClient(spawn)` builds a client around any
// worker. A one-line pnpm patch (patches/clingo-wasm@0.6.0.patch) adds
// `./dist/*` to the package's `exports`, so each engine creates its own client
// with its own worker running the package's worker module. That gives one
// clingo instance per worker with no nested workers, in the browser and in
// Node. Parallelism comes from these instances, not from clingo threads.
import type { AspEngine, SolveRequest, SolveResult } from './api';
import type { ClingoEngine } from './clingo-engine';

/** Hardware threads minus one, at least 1 and at most 4 (spec §9, "Default limits"). */
export function defaultPoolSize(hardwareThreads: number): number {
  return Math.min(4, Math.max(1, hardwareThreads - 1));
}

export interface JobOptions {
  signal?: AbortSignal;
  /** Higher runs first; equal priorities run in arrival order. Default 0. */
  priority?: number;
}

export interface TrackedResult {
  result: SolveResult;
  /** Index of the engine that ran the job; -1 if it was cancelled while queued. */
  engine: number;
  /** Times from performance.now(), in ms. */
  queuedAt: number;
  startedAt: number;
  endedAt: number;
}

interface Job {
  req: SolveRequest;
  opts: JobOptions;
  seq: number;
  queuedAt: number;
  resolve: (r: TrackedResult) => void;
  reject: (e: unknown) => void;
  /** Removes the job's abort listener; set when the job has a signal. */
  unlisten?: () => void;
}

type Listener = () => void;

export class EnginePool implements AspEngine {
  readonly version: string;
  private readonly engines: ClingoEngine[];
  private readonly idle: boolean[];
  private queue: Job[] = [];
  private seq = 0;
  private listeners = new Set<Listener>();

  constructor(engines: ClingoEngine[]) {
    if (engines.length === 0) throw new Error('an engine pool needs at least one engine');
    this.engines = engines;
    this.idle = engines.map(() => true);
    this.version = engines[0]!.version;
  }

  get size(): number {
    return this.engines.length;
  }

  get busyCount(): number {
    return this.idle.filter((i) => !i).length;
  }

  get queuedCount(): number {
    return this.queue.length;
  }

  /** Total worker restarts across the pool. */
  get restarts(): number {
    return this.engines.reduce((n, e) => n + e.restarts, 0);
  }

  /** Called whenever a job starts or ends; returns an unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Loads clingo in every engine up front. */
  async init(): Promise<void> {
    await Promise.all(this.engines.map((e) => e.init()));
  }

  solve(req: SolveRequest, signal?: AbortSignal): Promise<SolveResult> {
    return this.submit(req, { signal }).then((t) => t.result);
  }

  /** Like solve, but also reports which engine ran the job, and when. */
  submit(req: SolveRequest, opts: JobOptions = {}): Promise<TrackedResult> {
    return new Promise((resolve, reject) => {
      const job: Job = { req, opts, seq: this.seq++, queuedAt: performance.now(), resolve, reject };
      const { signal } = opts;
      if (signal) {
        const onAbort = () => {
          // a queued job is dropped; a running one is cancelled by its engine
          const i = this.queue.indexOf(job);
          if (i >= 0) {
            this.queue.splice(i, 1);
            const now = performance.now();
            resolve({
              result: {
                status: 'unknown',
                models: [],
                exhausted: false,
                diagnostics: [],
                stats: { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 },
              },
              engine: -1,
              queuedAt: job.queuedAt,
              startedAt: now,
              endedAt: now,
            });
            this.emit();
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        // a check may make very many calls on one signal: the listener goes when the job starts
        job.unlisten = () => signal.removeEventListener('abort', onAbort);
      }
      this.queue.push(job);
      this.queue.sort((a, b) => (b.opts.priority ?? 0) - (a.opts.priority ?? 0) || a.seq - b.seq);
      this.pump();
    });
  }

  /** Terminates every worker. Queued jobs are rejected. */
  async dispose(): Promise<void> {
    for (const job of this.queue.splice(0)) job.reject(new Error('engine pool disposed'));
    await Promise.all(this.engines.map((e) => e.dispose()));
  }

  private pump(): void {
    for (let i = 0; i < this.engines.length && this.queue.length > 0; i++) {
      if (!this.idle[i]) continue;
      const job = this.queue.shift()!;
      job.unlisten?.();
      this.idle[i] = false;
      void this.run(i, job);
    }
    this.emit();
  }

  private async run(i: number, job: Job): Promise<void> {
    const startedAt = performance.now();
    try {
      const result = await this.engines[i]!.solve(job.req, job.opts.signal);
      job.resolve({
        result,
        engine: i,
        queuedAt: job.queuedAt,
        startedAt,
        endedAt: performance.now(),
      });
    } catch (e) {
      job.reject(e);
    } finally {
      this.idle[i] = true;
      this.pump();
    }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
