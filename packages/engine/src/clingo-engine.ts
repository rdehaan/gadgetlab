import type { AspEngine, Diagnostic, SolveRequest, SolveResult } from './api';
import { parseDiagnostics } from './diagnostics';
import { CLINGO_VERSION, CLINGO_WASM_VERSION } from './versions';

/** The subset of clingo-wasm's JSON result that the engine reads. */
interface RawResult {
  Result: 'SATISFIABLE' | 'UNSATISFIABLE' | 'UNKNOWN' | 'OPTIMUM FOUND' | 'ERROR';
  Error?: string;
  Solver?: string;
  Call?: { Witnesses?: { Value: string[] }[] }[];
  Models?: { More: 'yes' | 'no'; Number: number };
  Time?: { Total: number; Solve: number };
  Stats?: { LP?: { Atoms?: number; Rules?: { Original?: number } } };
  Warnings?: string[];
}

/**
 * The client created by clingo-wasm's `createClient`: one worker, one
 * request at a time, and `restart` terminates the worker.
 */
export interface ClingoClient {
  run(program: string, models?: number, options?: string[]): Promise<unknown>;
  init(wasmUrl?: string): Promise<void>;
  restart(wasmUrl?: string): Promise<void>;
}

export interface ClingoEngineOptions {
  /** Creates the client; called once. */
  createClient: () => ClingoClient;
  /**
   * Where to load clingo.wasm from. Passing it selects clingo's
   * single-threaded build and is required after every restart, because a
   * restarted worker otherwise falls back to the package's default location.
   */
  wasmUrl: string;
}

/** Thrown into a running solve's race when it is cancelled or times out. */
class Interrupted {
  constructor(readonly reason: 'timeout' | 'abort') {}
}

/** Turns a request into clingo's command-line options. Exported for tests. */
export function toOptions(req: SolveRequest): string[] {
  const opts = ['--stats'];
  for (const [name, value] of Object.entries(req.consts ?? {})) {
    if (!/^[a-z_][A-Za-z0-9_']*$/.test(name) || !Number.isInteger(value)) {
      throw new Error(`invalid constant ${name}=${value}`);
    }
    opts.push(`-c ${name}=${value}`);
  }
  if (req.project) opts.push('--project');
  if (req.enumMode && req.enumMode !== 'auto') opts.push(`--enum-mode=${req.enumMode}`);
  if (req.randomise) {
    const seed = req.randomise.seed;
    if (!Number.isInteger(seed) || seed < 0) throw new Error(`invalid seed ${seed}`);
    opts.push('--rand-freq=1', '--sign-def=rnd', `--seed=${seed}`);
  }
  return opts;
}

const UNKNOWN_STATS = { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 };

function interrupted(): SolveResult {
  return { status: 'unknown', models: [], exhausted: false, diagnostics: [], stats: UNKNOWN_STATS };
}

function errorResult(diagnostics: Diagnostic[]): SolveResult {
  return { status: 'error', models: [], exhausted: false, diagnostics, stats: UNKNOWN_STATS };
}

/** Maps clingo-wasm's JSON result to a SolveResult. Exported for tests. */
export function toResult(raw: RawResult, req: SolveRequest): SolveResult {
  if (raw.Result === 'ERROR') {
    const diagnostics = parseDiagnostics(raw.Error ?? 'unknown clingo error', 'error');
    return errorResult(diagnostics);
  }
  const diagnostics = (raw.Warnings ?? []).flatMap((w) => parseDiagnostics(w, 'info'));
  let models = (raw.Call ?? []).flatMap((call) => (call.Witnesses ?? []).map((w) => w.Value));
  const consequences = req.enumMode === 'brave' || req.enumMode === 'cautious';
  if (consequences) models = models.length > 0 ? [models[models.length - 1]!] : [];
  const status =
    raw.Result === 'UNSATISFIABLE' ? 'unsat' : raw.Result === 'UNKNOWN' ? 'unknown' : 'sat';
  const total = raw.Time?.Total ?? 0;
  const solve = raw.Time?.Solve ?? 0;
  return {
    status,
    models,
    // brave and cautious reasoning always run to the fixpoint unless interrupted
    exhausted: consequences ? status !== 'unknown' : raw.Models?.More === 'no',
    diagnostics,
    stats: {
      groundMs: Math.max(0, (total - solve) * 1000),
      solveMs: solve * 1000,
      atoms: raw.Stats?.LP?.Atoms ?? 0,
      rules: raw.Stats?.LP?.Rules?.Original ?? 0,
    },
  };
}

/**
 * One clingo instance in its own worker. Requests are served one at a time in
 * arrival order. A timeout or an abort terminates the worker; the next request
 * gets a fresh one.
 */
export class ClingoEngine implements AspEngine {
  readonly version = `clingo-wasm ${CLINGO_WASM_VERSION} / clingo ${CLINGO_VERSION}`;
  private readonly client: ClingoClient;
  private readonly wasmUrl: string;
  private tail: Promise<unknown> = Promise.resolve();
  private ready: Promise<void> | undefined;
  private busy = false;
  /** Number of worker restarts so far (after cancellation or timeout). */
  restarts = 0;

  constructor(opts: ClingoEngineOptions) {
    this.client = opts.createClient();
    this.wasmUrl = opts.wasmUrl;
  }

  /** Starts the worker and loads the wasm module, so the first solve is fast. */
  init(): Promise<void> {
    this.ready ??= this.client.init(this.wasmUrl).catch((e: unknown) => {
      this.ready = undefined;
      throw e;
    });
    return this.ready;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  solve(req: SolveRequest, signal?: AbortSignal): Promise<SolveResult> {
    const result = this.tail.then(() => this.exec(req, signal));
    this.tail = result.catch(() => undefined);
    return result;
  }

  /** Terminates the worker. The engine can still be used afterwards. */
  async dispose(): Promise<void> {
    this.ready = undefined;
    await this.client.restart();
  }

  private async exec(req: SolveRequest, signal?: AbortSignal): Promise<SolveResult> {
    if (signal?.aborted) return interrupted();
    let options: string[];
    try {
      options = toOptions(req);
    } catch (e) {
      return errorResult([{ severity: 'error', message: String((e as Error).message) }]);
    }
    try {
      await this.init();
    } catch (e) {
      return errorResult([{ severity: 'error', message: `cannot load clingo: ${String(e)}` }]);
    }
    // the signal may have fired while clingo was loading
    if (signal?.aborted) return interrupted();

    this.busy = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const stop = new Promise<never>((_, reject) => {
      if (req.timeoutMs !== undefined) {
        timer = setTimeout(() => reject(new Interrupted('timeout')), req.timeoutMs);
      }
      if (signal) {
        onAbort = () => reject(new Interrupted('abort'));
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    const run = this.client.run(req.program, req.models ?? 1, options);
    try {
      const raw = (await Promise.race([run, stop])) as RawResult;
      return toResult(raw, req);
    } catch (e) {
      if (!(e instanceof Interrupted)) throw e;
      // terminate the worker: the pending run resolves with an error we ignore
      this.restarts++;
      this.ready = undefined;
      await this.client.restart();
      await run.catch(() => undefined);
      return interrupted();
    } finally {
      this.busy = false;
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  }
}
