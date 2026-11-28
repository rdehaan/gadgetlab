// The project check driver, shared by the CLI and (from milestone 3) the UI:
// lint the project, compute relations, check properties, contracts and
// `implement` statements, and run the tests of reductions.
import type { AspEngine } from '@gadgetlab/engine/api';
import { assembleContract, assembleGadget } from './assemble';
import { compositeRelations, representativeRelation } from './compose';
import { checkContract, type ContractDiff } from './contract';
import { fingerprint, type ResultCache } from './fingerprint';
import { stripComments } from './formula';
import { assumingMessage, checkImplement, trustedStubs } from './implement';
import { lint, statementsOf } from './lint';
import { withoutNotes } from './notes';
import type { TestCoverage } from './coverage';
import type { Limits } from './limits';
import { DEFAULT_LIMITS } from './limits';
import {
  getBlock,
  type Reduction,
  type Block,
  type Contract,
  type Gadget,
  type Project,
  type ProjectDiagnostic,
  type Property,
  testSubject,
} from './model';
import { ComposeError, composeContext, type ComposeContext } from './parts';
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
import { checkKnownAnswer, type KnownReport } from './known';
import { runProblemTest } from './problemtest';
import { isFailure, type ObjectStatus } from './status';
import {
  runTest,
  testOptions,
  type InstanceRow,
  type ResolvedTestOptions,
  type RunTestOptions,
  type TestProgress,
  type TestSummary,
} from './testrun';

export type { ObjectStatus } from './status';

/** The result of one parameter binding of a property. */
export interface BindingReport {
  params: Record<string, number>;
  /** For composites and stubs: `abstract`, `concrete` or `contract`. */
  side?: 'abstract' | 'concrete' | 'contract';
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
  /**
   * For gadgets: the relation. For a composite, the one that stands for it
   * as a child (spec §4): abstract, or concrete in mode `concrete`. For a
   * stub, its contract.
   */
  relation?: Relation & RelationTable;
  /** For composites: the relation of each side that was computed. */
  sides?: Partial<Record<'abstract' | 'concrete', Relation & RelationTable>>;
  /** For composites in mode `both`: the rows that differ between the sides. */
  refinement?: { onlyAbstract: string[][]; onlyConcrete: string[][] };
  /** For properties: one entry per parameter binding. */
  bindings?: BindingReport[];
  /** For contracts and `implement` statements: the mode and the rows that differ. */
  contract?: { mode: Contract['mode']; diff?: ContractDiff; realised?: number; allowed?: number };
  /** The SHA-256 fingerprint of the check's inputs (spec §9). */
  fingerprint?: string;
  /** True if the result came from the result cache. */
  cached?: boolean;
  /** The solver calls made, for check export. Not part of the JSON output. */
  calls?: SolverCall[];
  /** For tests: the summary and one row per source instance (spec §6, "Results"). */
  test?: {
    summary: TestSummary;
    rows: InstanceRow[];
    options: ResolvedTestOptions;
    /** M19: what the family exercised (tests on a reduction). */
    coverage?: TestCoverage;
  };
  /** For instances with `expect` statements (M14): what was expected and what was found. */
  known?: KnownReport;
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
  /** False leaves tests out: they are reported as not checked. Default true. */
  tests?: boolean;
  /** For tests: instances in flight at once (default 4). */
  concurrency?: number;
  /** For tests: called after each instance. */
  onProgress?: (name: string, p: TestProgress) => void;
}

export function kindOf(b: Block): string {
  return b.kind === 'gadget' && b.variant !== 'concrete' ? b.variant : b.kind;
}

/**
 * The gadgets a composite places. A `place` whose gadget is not a constant
 * (written by a rule with a variable) could place any gadget of the problem,
 * so then every gadget of the problem counts.
 */
export function placedGadgets(project: Project, g: Gadget | Reduction): string[] {
  const sub = g.subs.find((s) => s.name === (g.kind === 'gadget' ? 'parts' : 'rules'));
  const problem = g.kind === 'gadget' ? g.problem.name : g.target.name;
  if (!sub) return [];
  const out = new Set<string>();
  for (const st of statementsOf(sub)) {
    for (const h of st.head) {
      if (h.name !== 'place' || h.arity !== 2) continue;
      const name = h.firstArg?.trim() ?? '';
      if (/^[a-z][A-Za-z0-9_]*$/.test(name)) out.add(name);
      else
        for (const b of project.blocks)
          if (b.kind === 'gadget' && b.problem.name === problem && b.name !== g.name)
            out.add(b.name);
    }
  }
  return [...out];
}

/**
 * The names a block depends on, itself included. A composite depends on the
 * gadgets it places; a stub on its contracts and its implementation.
 */
export function dependencies(project: Project, name: string): Set<string> {
  const out = new Set<string>();
  const visit = (n: string) => {
    if (out.has(n)) return;
    out.add(n);
    const b = project.byName.get(n);
    if (!b) return;
    switch (b.kind) {
      case 'instance':
        visit(b.problem.name);
        break;
      case 'gadget':
        visit(b.problem.name);
        if (b.variant === 'composite') for (const g of placedGadgets(project, b)) visit(g);
        if (b.variant === 'stub')
          for (const x of project.blocks) {
            if (x.kind === 'contract' && x.gadget.name === b.name) visit(x.name);
            if (x.kind === 'implement' && x.stub.name === b.name) visitImplement(x);
          }
        break;
      case 'contract':
      case 'property':
        visit(b.gadget.name);
        break;
      case 'implement':
        visitImplement(b);
        break;
      case 'reduction':
        visit(b.source.name);
        visit(b.target.name);
        for (const g of placedGadgets(project, b)) visit(g);
        break;
      case 'test':
        visit(b.reduction.name);
        for (const r of b.instancesFrom ?? []) visit(r.name);
        break;
      case 'problem':
        break;
      case 'synthesis':
        visit(b.problem.name);
        for (const x of project.blocks)
          if ((x.kind === 'property' || x.kind === 'contract') && x.gadget.name === b.name)
            visit(x.name);
        break;
    }
  };
  const visitImplement = (b: Extract<Block, { kind: 'implement' }>) => {
    if (out.has(b.name)) return;
    out.add(b.name);
    visit(b.stub.name);
    visit(b.gadget.name);
  };
  visit(name);
  return out;
}

/** True if a check involves composition: a composite, a stub, or `implement`. */
export function isComposed(project: Project, b: Block): boolean {
  if (b.kind === 'implement' || b.kind === 'test' || b.kind === 'reduction') return true;
  const g = targetGadget(project, b);
  return g !== undefined && g.variant !== 'concrete';
}

/** The text of the blocks a check depends on, by name: the input of composed fingerprints. */
function dependencyTexts(project: Project, name: string): [string, string][] {
  const out: [string, string][] = [];
  const deps = dependencies(project, name);
  for (const b of project.blocks) {
    if (deps.has(b.name))
      out.push([b.name, withoutNotes(b.file.text.slice(b.span.start, b.span.end))]);
  }
  return out.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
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
      quantifiedCalls: limits.quantifiedCalls,
      timeoutMs: limits.explicitTimeoutMs,
    },
  };
  try {
    if (block.kind === 'reduction') return undefined;
    if (block.kind === 'instance') {
      // a known answer: the instance and its problem decide it
      return await fingerprint({
        ...common,
        check: 'known answer',
        expect: { answer: block.expect?.answer, count: block.expect?.count },
        blocks: dependencyTexts(project, block.name),
      });
    }
    if (block.kind === 'test') {
      // a test's programs exist only per instance: the fingerprint covers the
      // text of the test, its reduction, both problems, the placed gadgets
      // and named instances, and the limits that bound it
      return await fingerprint({
        ...common,
        check: 'test',
        test: { callTimeoutMs: limits.testCallTimeoutMs, aliasFacts: limits.aliasFacts },
        blocks: dependencyTexts(project, block.name),
      });
    }
    if (isComposed(project, block)) {
      // the programs of composed checks need solver calls (ground parts, child
      // relations) before they exist, so the fingerprint covers their inputs:
      // the text of every block the check depends on
      return await fingerprint({
        ...common,
        check: block.kind === 'gadget' ? block.variant : block.kind,
        blocks: dependencyTexts(project, block.name),
      });
    }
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

/**
 * The blocks that get an object report: everything but problems and
 * generators (M21), and instances only when they state their answer (M14).
 */
export function reportedBlocks(project: Project): Block[] {
  return project.blocks.filter(
    (b) =>
      b.kind !== 'problem' &&
      b.kind !== 'generator' &&
      (b.kind !== 'instance' || b.expect !== undefined),
  );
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
  // synthesis (M17) runs only when started; its properties and contracts are its target
  if (b.kind === 'synthesis')
    return {
      name: b.name,
      kind,
      status: blocked.has(b.name) ? 'blocked' : 'not-checked',
      message: blocked.has(b.name)
        ? 'not run: fix the errors in this block first'
        : 'not run: a synthesis runs only when started (Run in the app, or gadgetlab synth)',
    };
  if (
    (b.kind === 'property' || b.kind === 'contract') &&
    project.byName.get(b.gadget.name)?.kind === 'synthesis'
  )
    return {
      name: b.name,
      kind,
      status: 'not-checked',
      message: `a target of synthesis \`${b.gadget.name}\`: it is checked on the gadgets the search tries`,
    };
  if (b.kind === 'reduction' || b.kind === 'test') {
    const bad = [...dependencies(project, b.name)].find((d) => blocked.has(d));
    if (bad !== undefined)
      return {
        name: b.name,
        kind,
        status: 'blocked',
        message: `not ${b.kind === 'test' ? 'run' : 'checked'}: fix the errors in ${bad === b.name ? 'this block' : `\`${bad}\``} first`,
      };
    if (b.kind === 'test' && testSubject(project, b)?.kind === 'problem') return undefined;
    const red = b.kind === 'test' ? getBlock(project, b.reduction.name, 'reduction') : b;
    const problems = red
      ? [red.source.name, red.target.name].map((n) => getBlock(project, n, 'problem'))
      : [];
    if (!red || problems.some((p) => !p))
      return {
        name: b.name,
        kind,
        status: 'blocked',
        message: 'not checked: unknown reduction or problem',
      };
    if (b.kind === 'reduction') {
      const tests = project.blocks.filter((t) => t.kind === 'test' && t.reduction.name === b.name);
      return {
        name: b.name,
        kind,
        status: 'ok',
        message: tests.length
          ? `checked by its test${tests.length === 1 ? '' : 's'}: ${tests.map((t) => t.name).join(', ')}`
          : 'no test runs it yet',
      };
    }
    return undefined;
  }
  if (b.kind === 'instance') {
    const bad = [b.name, b.problem.name].find((d) => blocked.has(d));
    if (bad !== undefined || !getBlock(project, b.problem.name, 'problem'))
      return {
        name: b.name,
        kind,
        status: 'blocked',
        message: `not checked: fix the errors in ${bad && bad !== b.name ? `\`${bad}\`` : 'this instance or its problem'} first`,
      };
    return undefined;
  }
  const checkable =
    b.kind === 'implement' ||
    ((b.kind === 'gadget' || b.kind === 'property' || b.kind === 'contract') &&
      target !== undefined);
  if (!checkable) {
    return {
      name: b.name,
      kind,
      status: blocked.has(b.name) ? 'blocked' : 'not-checked',
      message: blocked.has(b.name)
        ? 'not checked: fix the errors in this block first'
        : 'not checked',
    };
  }
  const deps = isComposed(project, b)
    ? [...dependencies(project, b.name)]
    : [b.name, target!.name, target!.problem.name];
  const problemName = b.kind === 'implement' ? undefined : target!.problem.name;
  const bad = deps.find((d) => blocked.has(d));
  if (bad !== undefined || (problemName && !getBlock(project, problemName, 'problem'))) {
    return {
      name: b.name,
      kind,
      status: 'blocked',
      message:
        b === target
          ? `not computed: fix the errors in ${bad && bad !== b.name ? `\`${bad}\`` : 'this gadget or its problem'} first`
          : `not checked: fix the errors in ${bad && bad !== b.name ? `\`${bad}\`` : 'this block, its gadget or its problem'} first`,
    };
  }
  return undefined;
}

export interface CheckObjectOptions extends Omit<
  CheckOptions,
  'only' | 'onProgress' | 'tests' | 'concurrency'
> {
  /** Blocks blocked by errors; computed from lint when absent. */
  blocked?: Set<string>;
  /** Relations shared between the checks of one run. */
  relations?: RelationCache;
  /** Ground parts, flattenings and implement checks shared between the checks of one run. */
  compose?: ComposeContext;
  /** For tests: called after each instance, so results can be streamed. */
  onProgress?: (p: TestProgress) => void;
  /** For tests: instances in flight at once (default 4). */
  concurrency?: number;
}

/** Only definite results are worth keeping in a result cache. */
export function isDefinite(status: ObjectStatus): boolean {
  return status === 'ok' || status === 'verified' || status === 'refuted' || status === 'tested';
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
  const fp = await checkFingerprint(project, b, engine.version, limits);
  const hit = fp !== undefined ? await opts.cache?.get(fp) : undefined;
  if (hit) return { object: { ...hit, name: b.name, cached: true }, diagnostics: [] };
  const ctx = opts.compose ?? composeContext(project, engine, { limits, relations, ...signal });
  const report = await runCheck(project, b, engine, limits, relations, signal, ctx, {
    ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
  });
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
  const compose = composeContext(project, engine, {
    ...(opts.limits ? { limits: opts.limits } : {}),
    relations,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const objects: ObjectReport[] = [];
  for (const b of reportedBlocks(project)) {
    if (opts.only !== undefined && b.name !== opts.only) continue;
    if (b.kind === 'test' && opts.tests === false && !staticReport(project, b, blocked)) {
      objects.push({
        name: b.name,
        kind: 'test',
        status: 'not-checked',
        message: 'not run: tests were left out of this check',
      });
      continue;
    }
    const { onProgress, tests: _tests, ...rest } = opts;
    const r = await checkObject(project, b, engine, {
      ...rest,
      blocked,
      relations,
      compose,
      ...(onProgress ? { onProgress: (p: TestProgress) => onProgress(b.name, p) } : {}),
    });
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
  engine: AspEngine,
  limits: Limits,
  relations: RelationCache,
  signal: { signal?: AbortSignal },
  ctx: ComposeContext,
  run: RunTestOptions = {},
): Promise<{ object: ObjectReport; diagnostics: ProjectDiagnostic[] }> {
  const kind = kindOf(b);
  if (b.kind === 'instance') {
    const r = await checkKnownAnswer(project, b, engine, { limits, ...signal });
    return {
      diagnostics: r.diagnostics,
      object: {
        name: b.name,
        kind,
        status: r.status,
        message: r.message,
        known: r.known,
        calls: r.calls,
        timeMs: r.timeMs,
      },
    };
  }
  if (b.kind === 'test') {
    const subject = testSubject(project, b);
    const r =
      subject?.kind === 'problem'
        ? await runProblemTest(b, subject.problem, ctx, run)
        : await runTest(b, ctx, run);
    const red = getBlock(project, b.reduction.name, 'reduction');
    const target = red && getBlock(project, red.target.name, 'problem');
    return {
      diagnostics: r.diagnostics,
      object: {
        name: b.name,
        kind,
        status: r.status,
        message: r.message,
        test: {
          summary: r.summary,
          rows: r.rows,
          options: testOptions(b, target, limits),
          ...(r.coverage ? { coverage: r.coverage } : {}),
        },
        calls: r.calls,
        timeMs: r.timeMs,
      },
    };
  }
  if (b.kind === 'property') {
    const r = await evaluateProperty(project, b, engine, {
      limits,
      relations,
      compose: ctx,
      ...signal,
    });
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
    const r = await checkContract(project, b, engine, {
      limits,
      relations,
      compose: ctx,
      ...signal,
    });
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
  if (b.kind === 'implement') {
    const r = await checkImplement(b, ctx);
    let status: ObjectStatus = r.status;
    let message = r.message;
    if (status === 'verified' && r.stubs.length) {
      const trusted = await trustedStubs(r.stubs, ctx);
      if (trusted.length) {
        status = 'verified-assuming-stubs';
        message = assumingMessage(trusted, ctx);
      }
    }
    return {
      diagnostics: r.diagnostics,
      object: {
        name: b.name,
        kind,
        status,
        ...(message ? { message } : {}),
        contract: {
          mode: 'exact',
          ...(r.diff ? { diff: r.diff } : {}),
          ...(r.realised ? { realised: r.realised.rows.length } : {}),
          ...(r.allowed ? { allowed: r.allowed.rows.length } : {}),
        },
        calls: r.calls,
        timeMs: r.timeMs,
      },
    };
  }
  const gadget = b as Gadget;
  if (gadget.variant === 'composite') {
    const r = await compositeRelations(gadget, ctx);
    const table = (rel: Relation) => ({ ...rel, ...relationTable(rel) });
    const sides: ObjectReport['sides'] = {};
    if (r.relations.abstract) sides.abstract = table(r.relations.abstract);
    if (r.relations.concrete) sides.concrete = table(r.relations.concrete);
    return {
      diagnostics: r.diagnostics,
      object: {
        name: b.name,
        kind,
        status: r.status,
        ...(r.message ? { message: r.message } : {}),
        ...(r.relation ? { relation: table(r.relation) } : {}),
        sides,
        ...(r.refinement ? { refinement: r.refinement } : {}),
        calls: r.calls,
        timeMs: r.timeMs,
      },
    };
  }
  if (gadget.variant === 'stub') {
    const started = performance.now();
    try {
      const rep = await representativeRelation(gadget, {}, ctx);
      return {
        diagnostics: rep.result.diagnostics,
        object: {
          name: b.name,
          kind,
          status: 'ok',
          message: 'the relation of its exact contract',
          relation: { ...rep.relation, ...relationTable(rep.relation) },
          calls: [
            relationCall(
              'contract relation',
              rep.side.program,
              rep.result,
              relOptsOf(limits, signal),
            ),
          ],
          timeMs: performance.now() - started,
        },
      };
    } catch (e) {
      if (!(e instanceof ComposeError)) throw e;
      return {
        diagnostics: e.diagnostics,
        object: {
          name: b.name,
          kind,
          status: e.status,
          message: e.message,
          timeMs: performance.now() - started,
        },
      };
    }
  }
  // a concrete gadget: its relation
  const program = assembleGadget(project, gadget);
  const relOpts = relOptsOf(limits, signal);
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

function relOptsOf(limits: Limits, signal: { signal?: AbortSignal }) {
  return { rowLimit: limits.tableRows, timeoutMs: limits.explicitTimeoutMs, ...signal };
}
