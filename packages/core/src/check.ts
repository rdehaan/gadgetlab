// The project check driver, shared by the CLI and (from milestone 3) the UI:
// lint the project, compute relations, check properties and contracts, and
// report what later milestones add as not checked yet.
import type { AspEngine } from '@gadgetlab/engine/api';
import { assembleContract, assembleGadget } from './assemble';
import { checkContract, type ContractDiff } from './contract';
import { fingerprint, type ResultCache } from './fingerprint';
import { stripComments } from './formula';
import { lint } from './lint';
import type { Limits } from './limits';
import { DEFAULT_LIMITS } from './limits';
import {
  getBlock,
  type Block,
  type Contract,
  type Gadget,
  type Project,
  type ProjectDiagnostic,
  type Property,
} from './model';
import { evaluateProperty, sweepBindings, type Counterexample } from './property';
import {
  RelationCache,
  relationCall,
  relationRequest,
  relationTable,
  type Relation,
  type RelationTable,
  type SolverCall,
} from './relation';
import { isFailure, type ObjectStatus } from './status';

export type { ObjectStatus } from './status';

/** The result of one parameter binding of a property. */
export interface BindingReport {
  params: Record<string, number>;
  status: ObjectStatus;
  message?: string;
  counterexample?: Counterexample;
  stats: { queries: number; lookups: number; solverCalls: number; tableRows?: number };
  timeMs: number;
}

export interface ObjectReport {
  name: string;
  /** `gadget`, `composite`, `stub`, `contract`, `property`, `implement`, `reduction` or `test`. */
  kind: string;
  status: ObjectStatus;
  message?: string;
  /** For gadgets: the relation. */
  relation?: Relation & RelationTable;
  /** For properties: one entry per parameter binding. */
  bindings?: BindingReport[];
  /** For contracts: the mode and the rows that differ. */
  contract?: { mode: Contract['mode']; diff?: ContractDiff; realised?: number; allowed?: number };
  /** The SHA-256 fingerprint of the check's inputs (spec §9). */
  fingerprint?: string;
  /** True if the result came from the result cache. */
  cached?: boolean;
  /** The solver calls made, for check export. Not part of the JSON output. */
  calls?: SolverCall[];
  timeMs?: number;
}

export interface CheckReport {
  diagnostics: ProjectDiagnostic[];
  objects: ObjectReport[];
  /** No error diagnostic, and no object that is refuted, unknown, an error or blocked. */
  ok: boolean;
}

export interface CheckOptions {
  /** Check only this block and what it depends on. */
  only?: string;
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  /** Results by fingerprint: an unchanged check is never re-run. */
  cache?: ResultCache<ObjectReport>;
}

/** Why an object is not checked yet: the milestone that adds its check. */
const NOT_YET: Record<string, string> = {
  composite: 'composites are checked from milestone 5',
  stub: 'stubs are checked from milestone 5',
  implement: 'implement statements are checked from milestone 5',
  reduction: 'reductions are expanded from milestone 6',
  test: 'tests run from milestone 6',
};

export function kindOf(b: Block): string {
  return b.kind === 'gadget' && b.variant !== 'concrete' ? b.variant : b.kind;
}

/** The names a block depends on, itself included. */
export function dependencies(project: Project, name: string): Set<string> {
  const out = new Set<string>();
  const visit = (n: string) => {
    if (out.has(n)) return;
    out.add(n);
    const b = project.byName.get(n);
    if (!b) return;
    switch (b.kind) {
      case 'instance':
      case 'gadget':
        visit(b.problem.name);
        break;
      case 'contract':
      case 'property':
        visit(b.gadget.name);
        break;
      case 'implement':
        visit(b.stub.name);
        visit(b.gadget.name);
        break;
      case 'reduction':
        visit(b.source.name);
        visit(b.target.name);
        break;
      case 'test':
        visit(b.reduction.name);
        for (const r of b.instancesFrom ?? []) visit(r.name);
        break;
      case 'problem':
        break;
    }
  };
  visit(name);
  return out;
}

/** A formula's text as clingo would read it: comments removed, whitespace collapsed. */
function formulaText(p: Property): string {
  if (!p.formula) return '';
  return stripComments(p.file, p.formula.span.start, p.formula.span.end)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The fingerprint of a check: its assembled programs, constants, solve
 * options, formula or contract mode, the limits that bound it, and the engine
 * version. Undefined when the check cannot be assembled.
 */
export async function checkFingerprint(
  project: Project,
  block: Block,
  engineVersion: string,
  limits: Limits,
): Promise<string | undefined> {
  const relOpts = { rowLimit: limits.tableRows, timeoutMs: limits.explicitTimeoutMs };
  const common = {
    engine: engineVersion,
    limits: {
      tableRows: limits.tableRows,
      propertyCalls: limits.propertyCalls,
      timeoutMs: limits.explicitTimeoutMs,
    },
  };
  try {
    if (block.kind === 'gadget' && block.variant === 'concrete') {
      return await fingerprint({
        ...common,
        check: 'relation',
        request: relationRequest(assembleGadget(project, block), relOpts),
      });
    }
    if (block.kind === 'property') {
      const g = getBlock(project, block.gadget.name, 'gadget');
      const problem = g && getBlock(project, g.problem.name, 'problem');
      if (!g || !problem) return undefined;
      const program = assembleGadget(project, g, block);
      return await fingerprint({
        ...common,
        check: 'property',
        formula: formulaText(block),
        // query programs show the witness predicates, so witnesses depend on them
        witness: problem.witnessSig.map((w) => `${w.name}/${w.args.length}`),
        requests: sweepBindings(block, problem).map((params) =>
          relationRequest(program, { ...relOpts, params }),
        ),
      });
    }
    if (block.kind === 'contract') {
      const g = getBlock(project, block.gadget.name, 'gadget');
      if (!g) return undefined;
      return await fingerprint({
        ...common,
        check: 'contract',
        mode: block.mode,
        realised: relationRequest(assembleGadget(project, g, block), relOpts),
        allowed: relationRequest(assembleContract(project, block), relOpts),
      });
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** Diagnostics of the project (parse and lint), and the blocks their errors block. */
export function projectDiagnostics(
  project: Project,
  only?: string,
): { diagnostics: ProjectDiagnostic[]; blocked: Set<string> } {
  const scope = only !== undefined ? dependencies(project, only) : undefined;
  const inScope = (d: ProjectDiagnostic) => !scope || d.block === undefined || scope.has(d.block);
  const diagnostics = [...project.diagnostics, ...lint(project)].filter(inScope);
  const blocked = new Set(
    diagnostics.filter((d) => d.severity === 'error' && d.block).map((d) => d.block!),
  );
  return { diagnostics, blocked };
}

/** The blocks that get an object report: everything but problems and instances. */
export function reportedBlocks(project: Project): Block[] {
  return project.blocks.filter((b) => b.kind !== 'problem' && b.kind !== 'instance');
}

/** The gadget a check is about: the gadget itself, or the gadget of a property or contract. */
export function targetGadget(project: Project, b: Block): Gadget | undefined {
  return b.kind === 'gadget'
    ? b
    : b.kind === 'property' || b.kind === 'contract'
      ? getBlock(project, b.gadget.name, 'gadget')
      : undefined;
}

/**
 * The report of an object that needs no solver call: not checked yet in this
 * milestone, or blocked by errors. Undefined when the object must be checked.
 */
export function staticReport(
  project: Project,
  b: Block,
  blocked: Set<string>,
): ObjectReport | undefined {
  const kind = kindOf(b);
  const target = targetGadget(project, b);
  const checkable =
    (kind === 'gadget' || b.kind === 'property' || b.kind === 'contract') && target !== undefined;
  if (!checkable) {
    return {
      name: b.name,
      kind,
      status: blocked.has(b.name) ? 'blocked' : 'not-checked',
      message: blocked.has(b.name)
        ? 'not checked: fix the errors in this block first'
        : (NOT_YET[kind] ?? 'not checked'),
    };
  }
  if (target.variant !== 'concrete') {
    return {
      name: b.name,
      kind,
      status: 'not-checked',
      message: `${kind === 'property' ? 'properties' : `${kind}s`} of ${target.variant} gadgets are checked from milestone 5`,
    };
  }
  if (
    blocked.has(b.name) ||
    blocked.has(target.name) ||
    blocked.has(target.problem.name) ||
    !getBlock(project, target.problem.name, 'problem')
  ) {
    return {
      name: b.name,
      kind,
      status: 'blocked',
      message:
        b === target
          ? 'not computed: fix the errors in this gadget or its problem first'
          : 'not checked: fix the errors in this block, its gadget or its problem first',
    };
  }
  return undefined;
}

export interface CheckObjectOptions extends Omit<CheckOptions, 'only'> {
  /** Blocks blocked by errors; computed from lint when absent. */
  blocked?: Set<string>;
  /** Relations shared between the checks of one run. */
  relations?: RelationCache;
}

/** Only definite results are worth keeping in a result cache. */
export function isDefinite(status: ObjectStatus): boolean {
  return status === 'ok' || status === 'verified' || status === 'refuted';
}

/**
 * Checks one object (a gadget's relation, a property or a contract), or
 * reports why it is not checked. Uses and fills the result cache.
 */
export async function checkObject(
  project: Project,
  b: Block,
  engine: AspEngine,
  opts: CheckObjectOptions = {},
): Promise<{ object: ObjectReport; diagnostics: ProjectDiagnostic[] }> {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const blocked = opts.blocked ?? projectDiagnostics(project, b.name).blocked;
  const relations = opts.relations ?? new RelationCache();
  const signal = opts.signal ? { signal: opts.signal } : {};
  const fixed = staticReport(project, b, blocked);
  if (fixed) return { object: fixed, diagnostics: [] };
  const target = targetGadget(project, b)!;
  const fp = await checkFingerprint(project, b, engine.version, limits);
  const hit = fp !== undefined ? await opts.cache?.get(fp) : undefined;
  if (hit) return { object: { ...hit, name: b.name, cached: true }, diagnostics: [] };
  const report = await runCheck(project, b, target, engine, limits, relations, signal);
  const object: ObjectReport = { ...report.object, ...(fp ? { fingerprint: fp } : {}) };
  if (fp && opts.cache && isDefinite(object.status)) await opts.cache.set(fp, object);
  return { object, diagnostics: report.diagnostics };
}

/** Lints a project, computes the relations of its concrete gadgets, and checks properties and contracts. */
export async function checkProject(
  project: Project,
  engine: AspEngine,
  opts: CheckOptions = {},
): Promise<CheckReport> {
  const { diagnostics, blocked } = projectDiagnostics(project, opts.only);
  const relations = new RelationCache();
  const objects: ObjectReport[] = [];
  for (const b of reportedBlocks(project)) {
    if (opts.only !== undefined && b.name !== opts.only) continue;
    const r = await checkObject(project, b, engine, { ...opts, blocked, relations });
    diagnostics.push(...r.diagnostics);
    objects.push(r.object);
  }
  const ok =
    !diagnostics.some((d) => d.severity === 'error') && !objects.some((o) => isFailure(o.status));
  return { diagnostics: dedupe(diagnostics), objects, ok };
}

export function dedupe(diags: ProjectDiagnostic[]): ProjectDiagnostic[] {
  const seen = new Set<string>();
  return diags.filter((d) => {
    const k = JSON.stringify(d);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function runCheck(
  project: Project,
  b: Block,
  gadget: Gadget,
  engine: AspEngine,
  limits: Limits,
  relations: RelationCache,
  signal: { signal?: AbortSignal },
): Promise<{ object: ObjectReport; diagnostics: ProjectDiagnostic[] }> {
  const kind = kindOf(b);
  if (b.kind === 'property') {
    const r = await evaluateProperty(project, b, engine, { limits, relations, ...signal });
    return {
      diagnostics: r.diagnostics,
      object: {
        name: b.name,
        kind,
        status: r.status,
        ...(r.message ? { message: r.message } : {}),
        bindings: r.bindings.map(({ calls: _c, diagnostics: _d, ...rest }): BindingReport => rest),
        calls: r.bindings.flatMap((x) => x.calls),
        timeMs: r.timeMs,
      },
    };
  }
  if (b.kind === 'contract') {
    const r = await checkContract(project, b, engine, { limits, relations, ...signal });
    return {
      diagnostics: r.diagnostics,
      object: {
        name: b.name,
        kind,
        status: r.status,
        ...(r.message ? { message: r.message } : {}),
        contract: {
          mode: r.mode,
          ...(r.diff ? { diff: r.diff } : {}),
          ...(r.realised ? { realised: r.realised.rows.length } : {}),
          ...(r.allowed ? { allowed: r.allowed.rows.length } : {}),
        },
        calls: r.calls,
        timeMs: r.timeMs,
      },
    };
  }
  // a concrete gadget: its relation
  const program = assembleGadget(project, gadget);
  const relOpts = { rowLimit: limits.tableRows, timeoutMs: limits.explicitTimeoutMs, ...signal };
  const ports = gadget.ports.map((p) => p.key);
  const r = await relations.get(program, ports, gadget.name, engine, relOpts);
  return {
    diagnostics: r.diagnostics,
    object: {
      name: b.name,
      kind,
      status: r.status,
      ...(r.message ? { message: r.message } : {}),
      ...(r.relation ? { relation: { ...r.relation, ...relationTable(r.relation) } } : {}),
      calls: [relationCall('relation', program, r, relOpts)],
      timeMs: r.timeMs,
    },
  };
}
