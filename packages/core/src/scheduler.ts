// The check scheduler (spec §9, "Check scheduler"; spec §8, "Live checking").
//
// - Every check is a job with a fingerprint. A stored result whose
//   fingerprint differs from the current one is Stale; an unchanged check
//   with a definite result is never re-run.
// - Jobs have three priorities: interactive (the active tab), explicit runs,
//   and background work. The priority is also passed to the engine, so a
//   pool can order its own queue.
// - Interactive jobs run within the automatic-check budget (2 s by default).
//   A job that overruns it is stopped and its object stays Stale, waiting for
//   an explicit run; it is not reported as Unknown.
// - A new project version cancels the jobs whose fingerprint changed.
// - Results go to the injected result cache and stream to a listener.
//
// The scheduler is DOM-free; the UI drives it and renders its snapshot.
import type { AspEngine } from '@gadgetlab/engine/api';
import {
  checkFingerprint,
  checkObject,
  dedupe,
  isDefinite,
  kindOf,
  projectDiagnostics,
  reportedBlocks,
  staticReport,
  targetGadget,
  type ObjectReport,
} from './check';
import type { ResultCache } from './fingerprint';
import { DEFAULT_LIMITS, type Limits } from './limits';
import type { Block, Project, ProjectDiagnostic } from './model';
import { RelationCache } from './relation';
import type { ObjectStatus } from './status';
import type { InstanceRow } from './testrun';

export type Priority = 'interactive' | 'explicit' | 'background';

/** Numeric priorities, higher first; the values an `EnginePool` expects. */
export const PRIORITY_RANK: Record<Priority, number> = {
  interactive: 2,
  explicit: 1,
  background: 0,
};

/** The state of one object, as the UI shows it. */
export interface ObjectState {
  name: string;
  kind: string;
  /** The status to show: the current result's, `stale`, or a static status. */
  status: ObjectStatus;
  /** Why the status is what it is, when that needs saying. */
  note?: string;
  /** The last report, which may be stale (see `current`). */
  report?: ObjectReport;
  /** True if `report` matches the current fingerprint. */
  current: boolean;
  fingerprint?: string;
  queued: boolean;
  running: boolean;
  /** For a running test: how far it is, and the rows finished so far. */
  progress?: JobProgress;
}

/** The progress of a running test (spec §9, "Batching": results stream into the UI). */
export interface JobProgress {
  done: number;
  total: number;
  failures: number;
  rows: InstanceRow[];
}

export interface JobInfo {
  id: number;
  name: string;
  priority: Priority;
  state: 'queued' | 'running';
  startedAt?: number;
  /** For a running test: instances done and in total. */
  progress?: { done: number; total: number; failures: number };
}

export interface SchedulerSnapshot {
  /** Version counter of the project given to `update`. */
  version: number;
  objects: ObjectState[];
  jobs: JobInfo[];
  /** Parse and lint diagnostics, plus clingo diagnostics of current results. */
  diagnostics: ProjectDiagnostic[];
}

export interface SchedulerOptions {
  /** The engine, or one engine per priority (for example a pool with the priority bound). */
  engine: AspEngine | ((priority: Priority) => AspEngine);
  cache?: ResultCache<ObjectReport>;
  limits?: Partial<Limits>;
  /** Jobs that run at the same time. Default 4. */
  concurrency?: number;
  /** Called after every change of the snapshot. */
  onChange?: () => void;
  /** A clock in milliseconds; injectable for tests. */
  now?: () => number;
}

interface Job {
  id: number;
  name: string;
  fingerprint?: string;
  priority: Priority;
  seq: number;
  controller: AbortController;
  /** Set when the job is stopped by the interactive budget. */
  overBudget: boolean;
  state: 'queued' | 'running';
  startedAt?: number;
  progress?: JobProgress;
  relations: RelationCache;
  done: Promise<void>;
  finish: () => void;
}

interface Stored {
  report: ObjectReport;
  diagnostics: ProjectDiagnostic[];
}

/**
 * The checks the active tab runs automatically (spec §8): for a gadget, its
 * relation and all its properties and contracts; for a property or contract,
 * the same set for its gadget; for a stub, also its `implement` statement.
 */
export function activeChecks(project: Project, name: string): string[] {
  const b = project.byName.get(name);
  if (!b) return [];
  // a problem's tab checks the known answers of its instances (M14)
  if (b.kind === 'problem')
    return project.blocks
      .filter((x) => x.kind === 'instance' && x.expect && x.problem.name === name)
      .map((x) => x.name);
  const g = targetGadget(project, b);
  if (!g) return [name];
  const out = [g.name];
  for (const x of project.blocks) {
    if ((x.kind === 'property' || x.kind === 'contract') && x.gadget.name === g.name)
      out.push(x.name);
    // a stub's tab also checks its implementation
    if (x.kind === 'implement' && x.stub.name === g.name) out.push(x.name);
  }
  return out;
}

export class CheckScheduler {
  private project: Project | undefined;
  private version = 0;
  private limits: Limits;
  private readonly concurrency: number;
  private readonly now: () => number;
  private seq = 0;
  private nextId = 1;
  private readonly jobs: Job[] = [];
  /** The latest report per object name. */
  private readonly results = new Map<string, Stored>();
  /** Current fingerprints and static reports of the current project. */
  private fps = new Map<string, string | undefined>();
  private statics = new Map<string, ObjectReport>();
  private blocked = new Set<string>();
  private lintDiagnostics: ProjectDiagnostic[] = [];
  /** Fingerprints whose interactive run overran the budget: not retried automatically. */
  private readonly overBudget = new Set<string>();
  private readonly notes = new Map<string, { fp: string | undefined; note: string }>();
  private updating: Promise<void> = Promise.resolve();

  constructor(private readonly opts: SchedulerOptions) {
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.concurrency = Math.max(1, opts.concurrency ?? 4);
    this.now = opts.now ?? (() => performance.now());
  }

  get engineVersion(): string {
    return this.engineFor('background').version;
  }

  private engineFor(p: Priority): AspEngine {
    const e = this.opts.engine;
    return typeof e === 'function' ? e(p) : e;
  }

  /** Changes the limits; results checked under other limits become Stale. */
  async setLimits(limits: Partial<Limits>): Promise<void> {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    if (this.project) await this.update(this.project);
  }

  /**
   * Takes a new version of the project: re-lints it, recomputes every
   * fingerprint, cancels jobs whose inputs changed, and looks up unchanged
   * checks in the result cache.
   */
  update(project: Project): Promise<void> {
    const run = async () => {
      const version = ++this.version;
      const { diagnostics, blocked } = projectDiagnostics(project);
      const fps = new Map<string, string | undefined>();
      const statics = new Map<string, ObjectReport>();
      const engineVersion = this.engineVersion;
      for (const b of reportedBlocks(project)) {
        const fixed = staticReport(project, b, blocked);
        if (fixed) statics.set(b.name, fixed);
        else fps.set(b.name, await checkFingerprint(project, b, engineVersion, this.limits));
      }
      if (version !== this.version) return; // superseded while hashing
      this.project = project;
      this.blocked = blocked;
      this.lintDiagnostics = diagnostics;
      this.fps = fps;
      this.statics = statics;
      for (const j of [...this.jobs]) {
        if (!fps.has(j.name) || fps.get(j.name) !== j.fingerprint) this.stop(j);
      }
      // unchanged checks come from the cache
      if (this.opts.cache) {
        for (const [name, fp] of fps) {
          if (fp === undefined || this.isCurrent(name)) continue;
          const hit = await this.opts.cache.get(fp);
          if (version !== this.version) return;
          if (hit)
            this.results.set(name, { report: { ...hit, name, cached: true }, diagnostics: [] });
        }
      }
      this.changed();
    };
    this.updating = this.updating.then(run, run);
    return this.updating;
  }

  private isCurrent(name: string): boolean {
    const r = this.results.get(name);
    return r !== undefined && this.fps.has(name) && r.report.fingerprint === this.fps.get(name);
  }

  /**
   * Queues checks. Interactive runs skip objects with any current result and
   * those that overran the budget before; explicit and background runs skip
   * only objects with a definite current result. Resolves when they finish.
   */
  async run(names: string[], priority: Priority): Promise<void> {
    await this.updating;
    const relations = new RelationCache();
    const done: Promise<void>[] = [];
    for (const name of names) {
      if (!this.fps.has(name)) continue; // static, or unknown name
      const fp = this.fps.get(name);
      const current = this.isCurrent(name);
      if (current && isDefinite(this.results.get(name)!.report.status)) continue;
      if (priority === 'interactive' && (current || (fp && this.overBudget.has(fp)))) continue;
      // tests never run automatically: they wait for an explicit run (spec §8)
      if (priority === 'interactive' && this.project?.byName.get(name)?.kind === 'test') continue;
      const existing = this.jobs.find((j) => j.name === name && j.fingerprint === fp);
      if (existing) {
        // a queued job keeps its place; a raised priority also lifts the budget
        if (PRIORITY_RANK[priority] > PRIORITY_RANK[existing.priority])
          existing.priority = priority;
        done.push(existing.done);
        continue;
      }
      let finish!: () => void;
      const p = new Promise<void>((r) => (finish = r));
      const job: Job = {
        id: this.nextId++,
        name,
        ...(fp !== undefined ? { fingerprint: fp } : {}),
        priority,
        seq: this.seq++,
        controller: new AbortController(),
        overBudget: false,
        state: 'queued',
        relations,
        done: p,
        finish,
      };
      this.jobs.push(job);
      done.push(p);
    }
    this.changed();
    this.pump();
    await Promise.all(done);
  }

  /** Runs every checkable object that has no definite current result. */
  runAll(priority: Priority = 'explicit'): Promise<void> {
    return this.run([...this.fps.keys()], priority);
  }

  /** Cancels one job. Its object keeps its previous (stale) result. */
  cancel(id: number): void {
    const j = this.jobs.find((x) => x.id === id);
    if (j) {
      this.notes.set(j.name, { fp: j.fingerprint, note: 'cancelled' });
      this.stop(j);
      this.changed();
    }
  }

  cancelAll(): void {
    for (const j of [...this.jobs]) {
      this.notes.set(j.name, { fp: j.fingerprint, note: 'cancelled' });
      this.stop(j);
    }
    this.changed();
  }

  private stop(j: Job): void {
    j.controller.abort();
    if (j.state === 'queued') this.remove(j);
  }

  private remove(j: Job): void {
    const k = this.jobs.indexOf(j);
    if (k >= 0) this.jobs.splice(k, 1);
    j.finish();
  }

  private pump(): void {
    const running = this.jobs.filter((j) => j.state === 'running').length;
    const queued = this.jobs
      .filter((j) => j.state === 'queued')
      .sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || a.seq - b.seq);
    for (const j of queued.slice(0, Math.max(0, this.concurrency - running))) void this.start(j);
  }

  private async start(j: Job): Promise<void> {
    const project = this.project;
    const block: Block | undefined = project?.byName.get(j.name);
    j.state = 'running';
    j.startedAt = this.now();
    this.changed();
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (j.priority === 'interactive') {
      timer = setTimeout(() => {
        // a job raised to explicit while running keeps going
        if (j.priority !== 'interactive') return;
        j.overBudget = true;
        j.controller.abort();
      }, this.limits.autoCheckBudgetMs);
    }
    try {
      if (!project || !block) return;
      const r = await checkObject(project, block, this.engineFor(j.priority), {
        limits: this.limits,
        signal: j.controller.signal,
        blocked: this.blocked,
        relations: j.relations,
        ...(this.opts.cache ? { cache: this.opts.cache } : {}),
        concurrency: this.concurrency,
        onProgress: (p) => {
          // a new array per row: the UI memoises on it, so it must not be changed in place
          const before = j.progress?.rows ?? [];
          const rows = p.row ? [...before, p.row] : before;
          j.progress = { done: p.done, total: p.total, failures: p.failures, rows };
          this.progressed();
        },
      });
      if (j.overBudget) {
        if (j.fingerprint) this.overBudget.add(j.fingerprint);
        this.notes.set(j.name, {
          fp: j.fingerprint,
          note: `over the ${this.limits.autoCheckBudgetMs / 1000} s budget for automatic checks: run it explicitly`,
        });
      } else if (!j.controller.signal.aborted) {
        this.results.set(j.name, { report: r.object, diagnostics: r.diagnostics });
        this.notes.delete(j.name);
      }
    } catch (e) {
      if (!j.controller.signal.aborted) {
        this.results.set(j.name, {
          report: {
            name: j.name,
            kind: block ? kindOf(block) : 'unknown',
            status: 'error',
            message: (e as Error).message,
            ...(j.fingerprint ? { fingerprint: j.fingerprint } : {}),
          },
          diagnostics: [],
        });
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.remove(j);
      this.changed();
      this.pump();
    }
  }

  private changed(): void {
    this.opts.onChange?.();
  }

  private progressTimer: ReturnType<typeof setTimeout> | undefined;

  /** Progress of a test arrives per instance; listeners hear of it a few times a second. */
  private progressed(): void {
    if (this.progressTimer !== undefined) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = undefined;
      this.changed();
    }, 200);
  }

  /** Waits until no job is queued or running. */
  async idle(): Promise<void> {
    await this.updating;
    while (this.jobs.length > 0) await Promise.all(this.jobs.map((j) => j.done));
  }

  /** Jobs not yet stopped (a stopped job may still be winding down in its engine). */
  private live(): Job[] {
    return this.jobs.filter((j) => !j.controller.signal.aborted);
  }

  snapshot(): SchedulerSnapshot {
    const objects: ObjectState[] = [];
    const diagnostics = [...this.lintDiagnostics];
    for (const b of this.project ? reportedBlocks(this.project) : []) {
      const fixed = this.statics.get(b.name);
      const stored = this.results.get(b.name);
      const jobs = this.live().filter((j) => j.name === b.name);
      const queued = jobs.some((j) => j.state === 'queued');
      const running = jobs.some((j) => j.state === 'running');
      if (fixed) {
        objects.push({ ...stateBase(b, fixed), current: true, queued, running });
        continue;
      }
      const fp = this.fps.get(b.name);
      const current = this.isCurrent(b.name);
      if (current) diagnostics.push(...stored!.diagnostics);
      const n = this.notes.get(b.name);
      const note = n && n.fp === fp ? n.note : stored ? undefined : 'not run yet';
      objects.push({
        name: b.name,
        kind: kindOf(b),
        status: current ? stored!.report.status : 'stale',
        ...(note && !current ? { note } : {}),
        ...(stored ? { report: stored.report } : {}),
        current,
        ...(fp !== undefined ? { fingerprint: fp } : {}),
        queued,
        running,
        ...(jobs[0]?.progress ? { progress: jobs[0].progress } : {}),
      });
    }
    return {
      version: this.version,
      objects,
      jobs: this.live().map((j) => ({
        id: j.id,
        name: j.name,
        priority: j.priority,
        state: j.state,
        ...(j.startedAt !== undefined ? { startedAt: j.startedAt } : {}),
        ...(j.progress
          ? {
              progress: {
                done: j.progress.done,
                total: j.progress.total,
                failures: j.progress.failures,
              },
            }
          : {}),
      })),
      diagnostics: dedupe(diagnostics),
    };
  }
}

function stateBase(
  b: Block,
  report: ObjectReport,
): Omit<ObjectState, 'current' | 'queued' | 'running'> {
  return {
    name: b.name,
    kind: kindOf(b),
    status: report.status,
    ...(report.message ? { note: report.message } : {}),
    report,
  };
}
