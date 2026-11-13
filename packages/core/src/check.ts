// The project check driver, shared by the CLI and (from milestone 3) the UI:
// lint the project, compute what this milestone can compute, and report the
// rest as not checked yet.
import type { AspEngine } from '@gadgetlab/engine/api';
import { lint } from './lint';
import type { Limits } from './limits';
import { DEFAULT_LIMITS } from './limits';
import { getBlock, type Block, type Project, type ProjectDiagnostic } from './model';
import { computeRelation, relationTable, type Relation, type RelationTable } from './relation';

export type ObjectStatus = 'ok' | 'unknown' | 'error' | 'blocked' | 'not-checked';

export interface ObjectReport {
  name: string;
  /** `gadget`, `composite`, `stub`, `contract`, `property`, `implement`, `reduction` or `test`. */
  kind: string;
  status: ObjectStatus;
  message?: string;
  relation?: Relation & RelationTable;
  timeMs?: number;
}

export interface CheckReport {
  diagnostics: ProjectDiagnostic[];
  objects: ObjectReport[];
  /** No error diagnostics and no object that is unknown, an error or blocked. */
  ok: boolean;
}

export interface CheckOptions {
  /** Check only this block and what it depends on. */
  only?: string;
  limits?: Partial<Limits>;
  signal?: AbortSignal;
}

/** Why an object is not checked yet: the milestone that adds its check. */
const NOT_YET: Record<string, string> = {
  composite: 'composites are checked from milestone 5',
  stub: 'stubs are checked from milestone 5',
  contract: 'contracts are checked from milestone 2',
  property: 'properties are checked from milestone 2',
  implement: 'implement statements are checked from milestone 5',
  reduction: 'reductions are expanded from milestone 6',
  test: 'tests run from milestone 6',
};

function kindOf(b: Block): string {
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

/** Lints a project and computes the relations of its concrete gadgets. */
export async function checkProject(
  project: Project,
  engine: AspEngine,
  opts: CheckOptions = {},
): Promise<CheckReport> {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const scope = opts.only !== undefined ? dependencies(project, opts.only) : undefined;
  const inScope = (d: ProjectDiagnostic) => !scope || d.block === undefined || scope.has(d.block);
  const diagnostics = [...project.diagnostics, ...lint(project)].filter(inScope);
  const blocked = new Set(
    diagnostics.filter((d) => d.severity === 'error' && d.block).map((d) => d.block!),
  );

  const objects: ObjectReport[] = [];
  for (const b of project.blocks) {
    if (b.kind === 'problem' || b.kind === 'instance') continue;
    if (opts.only !== undefined && b.name !== opts.only) continue;
    const kind = kindOf(b);
    if (kind !== 'gadget' || b.kind !== 'gadget') {
      objects.push({ name: b.name, kind, status: 'not-checked', message: NOT_YET[kind] });
      continue;
    }
    if (
      blocked.has(b.name) ||
      blocked.has(b.problem.name) ||
      !getBlock(project, b.problem.name, 'problem')
    ) {
      objects.push({
        name: b.name,
        kind,
        status: 'blocked',
        message: 'not computed: fix the errors in this gadget or its problem first',
      });
      continue;
    }
    const r = await computeRelation(project, b, engine, {
      rowLimit: limits.tableRows,
      timeoutMs: limits.explicitTimeoutMs,
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    diagnostics.push(...r.diagnostics);
    objects.push({
      name: b.name,
      kind,
      status: r.status,
      ...(r.message ? { message: r.message } : {}),
      ...(r.relation ? { relation: { ...r.relation, ...relationTable(r.relation) } } : {}),
      timeMs: r.timeMs,
    });
  }
  const ok =
    !diagnostics.some((d) => d.severity === 'error') &&
    !objects.some((o) => o.status === 'unknown' || o.status === 'error' || o.status === 'blocked');
  return { diagnostics, objects, ok };
}
