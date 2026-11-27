// Property evaluation (spec §4, "How properties are evaluated"):
//
// 1. Compute the interface relation once (gadget + `assuming`), and cache it.
// 2. A `sat` or `forced` query whose literals are all ground interface atoms
//    is answered from the table; any other query costs one clingo call.
// 3. Quantifiers are expanded here, with short-circuiting; query results are
//    memoised by their ground text.
// 4. On failure, report the falsifying binding of the outermost universal
//    variables, the truth value of each query under it, and a witness for
//    each true query.
//
// `qsat(L1, …, Ln)` uses the quantified reading of a problem with quantified
// blocks (spec §7): the gadget's facts are decided by the quantified solver,
// with the observe rules, the `assuming` constraints and the literals added
// to the check. On a problem without quantified blocks it is `sat`.
//
// `forced(L1, …, Ln)` is the conjunction of `!sat(not Li)`. Limits: the
// solver-call budget per property gives Unknown; hitting the table-row limit
// makes every query fall back to a solver call. A limit never gives Verified.
import type { AspEngine } from '@gadgetlab/engine/api';
import {
  assembleQuery,
  mapDiagnostics,
  quantifiedParts,
  queryLines,
  type AssembledProgram,
  type ProgramPart,
} from './assemble';
import { gadgetSides, type Side, type SideName } from './compose';
import {
  compare,
  domainValues,
  EvalError,
  evalTerm,
  substituteLiteral,
  type Domain,
  type Formula,
  type FTerm,
  type Literal,
  type TermEnv,
  type VarRef,
} from './formula';
import { DEFAULT_LIMITS, type Limits } from './limits';
import {
  getBlock,
  isQuantified,
  type Problem,
  type Project,
  type ProjectDiagnostic,
  type Property,
} from './model';
import { assumingMessage, trustedStubs } from './implement';
import { ComposeError, composeContext, type ComposeContext } from './parts';
import { decideQuantified } from './quantified';
import { canonicalRows, relationCall, RelationCache, type SolverCall } from './relation';
import { combineStatuses } from './status';
import { showTerm, type Term } from './term';

export type PropertyStatus =
  'verified' | 'verified-assuming-stubs' | 'refuted' | 'unknown' | 'error' | 'not-checked';

/** One query as evaluated, for reports. */
export interface QueryRecord {
  /** The ground query, such as `sat(state(a,tt), state(out,tt))`. */
  query: string;
  value: boolean;
  /** Answered from the relation table, or by a solver call. */
  via: 'table' | 'solver';
  /**
   * For a true `sat`: a solution satisfying the literals (an interface state
   * for table lookups; interface and witness atoms for solver calls). For a
   * false `forced`: a solution violating one of the literals.
   */
  witness?: string[];
}

export interface Counterexample {
  /** The falsifying binding of the outermost universal variables, outermost first. */
  binding: { variable: string; value: string }[];
  /** Every query evaluated under that binding, in order. */
  queries: QueryRecord[];
}

export interface PropertyBinding {
  /** The swept parameter values of this binding; empty without a `for` clause. */
  params: Record<string, number>;
  /**
   * For composites and stubs: the side this result is about (spec §5). A
   * composite in mode `both` has one result per side.
   */
  side?: SideName;
  status: PropertyStatus;
  message?: string;
  counterexample?: Counterexample;
  stats: { queries: number; lookups: number; solverCalls: number; tableRows?: number };
  /** The solver calls made, starting with the relation. */
  calls: SolverCall[];
  diagnostics: ProjectDiagnostic[];
  timeMs: number;
  /** Internal: the stubs whose contracts the side used (removed before reporting). */
  stubs?: string[];
  /** Internal: the error is a query the side cannot answer (removed before reporting). */
  interfaceOnly?: boolean;
}

export interface PropertyResult {
  status: PropertyStatus;
  message?: string;
  /** One entry per parameter binding of the `for` clause (one entry without it). */
  bindings: PropertyBinding[];
  diagnostics: ProjectDiagnostic[];
  timeMs: number;
}

export interface PropertyOptions {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  /** Shares relations with other checks of the same run. */
  relations?: RelationCache;
  /** Shares ground parts, flattenings and implement checks with other checks. */
  compose?: ComposeContext;
}

class LimitError extends Error {}
/** A query that is not interface-only, on a side that has only a relation table (spec §4). */
class InterfaceOnlyError extends EvalError {}

/** All parameter bindings of a property's `for` clause, in order. */
export function sweepBindings(property: Property, problem: Problem): Record<string, number>[] {
  let out: Record<string, number>[] = [{}];
  const env: TermEnv = { vars: new Map(), params: new Map() };
  for (const s of property.sweeps) {
    if (!s.ast) throw new EvalError(`the domain of \`${s.param}\` does not parse`);
    const values = domainValues(s.ast, env, problem.sorts).map((v) => {
      if (v.t !== 'num')
        throw new EvalError(
          `parameter \`${s.param}\` takes integers; its domain contains \`${showTerm(v)}\``,
        );
      return v.v;
    });
    out = out.flatMap((b) => values.map((v) => ({ ...b, [s.param]: v })));
  }
  return out;
}

/**
 * Checks a property once per parameter binding. A concrete gadget is checked
 * on its relation program. A stub is checked on its contract, and a composite
 * on the sides its mode selects; there only interface-only queries are
 * allowed, except on the concrete side (spec §4). A composite in mode `both`
 * is checked on both sides; a query that the abstract side cannot answer
 * leaves the verdict to the concrete side. A result that used the contracts
 * of stubs taken on trust is "Verified, assuming stubs" (spec §5).
 */
export async function evaluateProperty(
  project: Project,
  property: Property,
  engine: AspEngine,
  opts: PropertyOptions = {},
): Promise<PropertyResult> {
  const started = performance.now();
  const gadget = getBlock(project, property.gadget.name, 'gadget');
  const problem = gadget && getBlock(project, gadget.problem.name, 'problem');
  const done = (
    status: PropertyStatus,
    message: string,
    diagnostics: ProjectDiagnostic[] = [],
  ): PropertyResult => ({
    status,
    message,
    bindings: [],
    diagnostics,
    timeMs: performance.now() - started,
  });
  if (!gadget || !problem) return done('error', 'the gadget or its problem is missing');
  const ast = property.formula?.ast;
  if (!ast) return done('error', 'the formula does not parse');
  let bindings: Record<string, number>[];
  try {
    bindings = sweepBindings(property, problem);
  } catch (e) {
    if (!(e instanceof EvalError)) throw e;
    return done('error', e.message);
  }
  if (bindings.length === 0) return done('error', 'the `for` clause has an empty domain');
  const relations = opts.relations ?? new RelationCache();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const ctx =
    opts.compose ??
    composeContext(project, engine, {
      limits,
      relations,
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  let perBinding: PropertyBinding[][];
  try {
    perBinding = await Promise.all(
      bindings.map(async (params) => {
        const { sides, unavailable } = await gadgetSides(gadget, params, ctx, {
          assuming: property,
        });
        const results = await Promise.all(
          sides.map((side) =>
            evaluateBinding(
              property,
              problem,
              ast,
              params,
              side,
              engine,
              limits,
              relations,
              opts.signal,
            ),
          ),
        );
        const tag = gadget.variant !== 'concrete';
        const out = results.map((r, k) => (tag ? { ...r, side: sides[k]!.name } : r));
        // in mode both, a query the abstract side cannot answer is left to the concrete side
        if (sides.some((x) => x.name === 'concrete'))
          for (const r of out)
            if (r.side === 'abstract' && r.status === 'error' && r.interfaceOnly) {
              r.status = 'not-checked';
              r.message = `${r.message}; the concrete side decides`;
            }
        for (const r of out) delete r.interfaceOnly;
        if (unavailable.length && out.length === 0)
          throw new ComposeError(unavailable.map((u) => u.message).join('; '));
        return out;
      }),
    );
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return done(e.status, e.message, e.diagnostics);
  }
  const results = perBinding.flat();
  // a side that used the contracts of stubs taken on trust is Verified, assuming stubs (spec §5)
  for (const r of results) {
    if (r.status !== 'verified' || !r.stubs?.length) continue;
    const trusted = await trustedStubs(r.stubs, ctx);
    if (trusted.length) {
      r.status = 'verified-assuming-stubs';
      r.message = assumingMessage(trusted, ctx);
    }
  }
  const counted = results.filter((r) => r.status !== 'not-checked' || r.side !== 'abstract');
  const status = combineStatuses((counted.length ? counted : results).map((r) => r.status));
  for (const r of results) delete r.stubs;
  const message = results.find((r) => r.status === status)?.message;
  return {
    status,
    ...(message ? { message } : {}),
    bindings: results,
    diagnostics: results.flatMap((r) => r.diagnostics),
    timeMs: performance.now() - started,
  };
}

async function evaluateBinding(
  property: Property,
  problem: Problem,
  ast: Formula,
  params: Record<string, number>,
  side: Side,
  engine: AspEngine,
  limits: Limits,
  relations: RelationCache,
  signal: AbortSignal | undefined,
): Promise<PropertyBinding> {
  const started = performance.now();
  const base: AssembledProgram = side.program;
  const relOpts = {
    rowLimit: limits.tableRows,
    timeoutMs: limits.explicitTimeoutMs,
    ...(signal ? { signal } : {}),
  };
  const rel = await relations.get(base, side.ports, property.name, engine, relOpts);
  const ev = new Evaluator(
    base,
    property.name,
    problem,
    new Map(Object.entries(base.consts)),
    engine,
    limits,
    signal,
    side.interfaceOnly ? side.name : undefined,
  );
  ev.calls.push(relationCall('relation', base, rel, relOpts));
  const result = (
    status: PropertyStatus,
    message?: string,
    counterexample?: Counterexample,
    interfaceOnly?: boolean,
  ): PropertyBinding => ({
    params,
    status,
    ...(message ? { message } : {}),
    ...(counterexample ? { counterexample } : {}),
    stats: {
      queries: ev.queries,
      lookups: ev.lookups,
      solverCalls: ev.solverCalls,
      ...(rel.relation ? { tableRows: rel.relation.rows.length } : {}),
    },
    calls: ev.calls,
    diagnostics: [...rel.diagnostics, ...ev.diagnostics],
    timeMs: performance.now() - started,
    ...(side.stubs.length ? { stubs: side.stubs } : {}),
    ...(interfaceOnly ? { interfaceOnly } : {}),
  });
  if (rel.status === 'error') return result('error', rel.message);
  if (rel.status === 'unknown' && (rel.reason !== 'row-limit' || side.interfaceOnly))
    return result('unknown', `relation: ${rel.message}`);
  if (rel.relation) ev.table = rel.relation.rows.map((r) => ({ atoms: r, set: new Set(r) }));
  try {
    if (await ev.formula(ast, new Map())) return result('verified');
    const cex = await ev.counterexample(ast);
    return result('refuted', undefined, cex);
  } catch (e) {
    if (e instanceof LimitError) return result('unknown', e.message);
    if (e instanceof InterfaceOnlyError) return result('error', e.message, undefined, true);
    if (e instanceof EvalError) return result('error', e.message);
    throw e;
  }
}

/** A ground literal of a query. */
interface GLit {
  /** Clingo body text. */
  text: string;
  /** For interface atoms: the atom, and whether it must be true. */
  atom?: string;
  positive?: boolean;
  /** The literal must be false (used by `forced`). */
  negate?: boolean;
}

interface Outcome {
  value: boolean;
  via: 'table' | 'solver';
  witness?: string[];
}

const MAX_RECORDS = 200;

class Evaluator {
  table?: { atoms: string[]; set: Set<string> }[];
  readonly calls: SolverCall[] = [];
  readonly diagnostics: ProjectDiagnostic[] = [];
  queries = 0;
  lookups = 0;
  solverCalls = 0;
  private readonly memo = new Map<string, Outcome>();
  private readonly counts = new Map<string, number>();
  /** The side's program split for the quantified reading, once a `qsat` needs it. */
  private quantified: { instance: ProgramPart; check: ProgramPart } | undefined;
  /** While building a counterexample: evaluate both sides of connectives, and record queries. */
  private recording: QueryRecord[] | undefined;

  constructor(
    private readonly base: AssembledProgram,
    private readonly block: string,
    private readonly problem: Problem,
    private readonly params: ReadonlyMap<string, number>,
    private readonly engine: AspEngine,
    private readonly limits: Limits,
    private readonly signal: AbortSignal | undefined,
    /** Set on sides with only a relation table: `abstract` or `contract`. */
    private readonly tableOnly?: SideName,
  ) {}

  private env(vars: ReadonlyMap<string, Term>): TermEnv {
    return { vars, params: this.params };
  }

  private *tuples(vars: VarRef[], domain: Domain, env: Map<string, Term>) {
    const values = domainValues(domain, this.env(env), this.problem.sorts);
    const n = vars.length;
    const idx = new Array<number>(n).fill(0);
    if (values.length === 0) return;
    for (;;) {
      const next = new Map(env);
      vars.forEach((v, k) => next.set(v.name, values[idx[k]!]!));
      yield next;
      let k = n - 1;
      while (k >= 0 && ++idx[k]! === values.length) idx[k--] = 0;
      if (k < 0) return;
    }
  }

  async formula(f: Formula, env: Map<string, Term>): Promise<boolean> {
    if (this.signal?.aborted) throw new LimitError('cancelled');
    switch (f.f) {
      case 'quant': {
        const want = f.q === 'exists';
        for (const next of this.tuples(f.vars, f.domain, env))
          if ((await this.formula(f.body, next)) === want) return want;
        return !want;
      }
      case 'not':
        return !(await this.formula(f.x, env));
      case 'bin': {
        const l = await this.formula(f.l, env);
        const full = this.recording !== undefined;
        switch (f.op) {
          case '&':
            if (!l && !full) return false;
            return (await this.formula(f.r, env)) && l;
          case '|':
            if (l && !full) return true;
            return (await this.formula(f.r, env)) || l;
          case '->':
            if (!l && !full) return true;
            return (await this.formula(f.r, env)) || !l;
          case '<->':
            return l === (await this.formula(f.r, env));
        }
        break;
      }
      case 'cmp': {
        const l = await this.counted(f.l, env);
        const r = await this.counted(f.r, env);
        return compare(f.op, evalTerm(l, this.env(env)), evalTerm(r, this.env(env)));
      }
      case 'query': {
        const lits = f.literals.map((l) => this.ground(l, env));
        const display = `${f.kind}(${lits.map((l) => l.text).join(', ')})`;
        const o =
          f.kind === 'forced'
            ? await this.forced(lits, display)
            : f.kind === 'qsat' && isQuantified(this.problem)
              ? await this.qsat(lits, display)
              : await this.sat(lits);
        if (this.recording && !this.recording.some((r) => r.query === display)) {
          if (this.recording.length < MAX_RECORDS)
            this.recording.push({
              query: display,
              value: o.value,
              via: o.via,
              ...(o.witness ? { witness: o.witness } : {}),
            });
        }
        return o.value;
      }
    }
    throw new Error('unreachable');
  }

  /** Replaces each `count(…)` inside a term by its value. */
  private async counted(x: FTerm, env: Map<string, Term>): Promise<FTerm> {
    switch (x.t) {
      case 'count': {
        const lits = x.literals.map((l) => this.ground(l, env));
        return { t: 'num', v: await this.count(lits) };
      }
      case 'fun':
        return { ...x, args: await Promise.all(x.args.map((a) => this.counted(a, env))) };
      case 'arith':
        return { ...x, l: await this.counted(x.l, env), r: await this.counted(x.r, env) };
      case 'minus':
        return { ...x, x: await this.counted(x.x, env) };
      default:
        return x;
    }
  }

  /**
   * `count(literals)`: the number of solutions that satisfy the literals, each
   * solution projected to the witness signature (and the interface atoms,
   * which the observe rules derive from it). One solver call that enumerates
   * them, up to the row limit.
   */
  private async count(lits: GLit[]): Promise<number> {
    const display = `count(${lits.map((l) => l.text).join(', ')})`;
    const hit = this.counts.get(display);
    if (hit !== undefined) return hit;
    this.queries++;
    if (this.tableOnly) {
      const where = this.tableOnly === 'abstract' ? 'the abstract side of a composite' : 'a stub';
      throw new InterfaceOnlyError(
        `\`count\` counts solutions of the gadget's facts and cannot be answered on ${where}`,
      );
    }
    if (this.solverCalls >= this.limits.propertyCalls)
      throw new LimitError(
        `more than ${this.limits.propertyCalls} solver calls (the property limit)`,
      );
    this.solverCalls++;
    const program = assembleQuery(
      this.base,
      lits.map((l) => ({ text: l.text })),
      this.problem.witnessSig,
      `query ${display}`,
      this.block,
    );
    const cap = this.limits.tableRows;
    const request = {
      program: program.text,
      consts: program.consts,
      models: cap + 1,
      project: true,
      timeoutMs: this.limits.explicitTimeoutMs,
    };
    const r = await this.engine.solve(request, this.signal);
    const diags = mapDiagnostics(program, r.diagnostics, this.block);
    this.diagnostics.push(...diags.filter((d) => d.severity !== 'info'));
    if (r.status === 'error') {
      this.calls.push({
        label: display,
        program,
        request,
        outcome: { kind: 'none', status: 'error' },
      });
      throw new EvalError(`clingo reported an error in the query ${display}`);
    }
    if (r.status === 'unknown' || (r.status === 'sat' && !r.exhausted && r.models.length <= cap)) {
      this.calls.push({
        label: display,
        program,
        request,
        outcome: { kind: 'none', status: 'unknown' },
      });
      throw new LimitError(
        this.signal?.aborted
          ? 'cancelled'
          : `no result for ${display} within ${this.limits.explicitTimeoutMs / 1000} s`,
      );
    }
    if (r.models.length > cap)
      throw new LimitError(`${display} has more than ${cap} solutions (the table row limit)`);
    const n = r.status === 'sat' ? r.models.length : 0;
    this.calls.push({
      label: display,
      program,
      request,
      outcome: { kind: 'query', satisfiable: n > 0 },
    });
    if (this.recording && !this.recording.some((q) => q.query === `${display} = ${n}`)) {
      if (this.recording.length < MAX_RECORDS)
        this.recording.push({ query: `${display} = ${n}`, value: n > 0, via: 'solver' });
    }
    this.counts.set(display, n);
    return n;
  }

  private ground(l: Literal, vars: ReadonlyMap<string, Term>): GLit {
    if (l.atom) {
      const atom = evalTerm(l.atom, this.env(vars));
      const shown = showTerm(atom);
      const text = 'not '.repeat(l.neg) + shown;
      const iface =
        atom.t === 'fun' &&
        !atom.neg &&
        atom.args.length === 2 &&
        (atom.name === 'state' || atom.name === 'summary');
      return iface ? { text, atom: shown, positive: l.neg !== 1 } : { text };
    }
    return { text: substituteLiteral(l, this.env(vars)) };
  }

  private async sat(lits: GLit[]): Promise<Outcome> {
    const key = lits.map((l) => (l.negate ? `¬(${l.text})` : l.text)).join(', ');
    const hit = this.memo.get(key);
    if (hit) return hit;
    this.queries++;
    let o: Outcome;
    if (this.tableOnly && !lits.every((l) => l.atom !== undefined)) {
      const where = this.tableOnly === 'abstract' ? 'the abstract side of a composite' : 'a stub';
      throw new InterfaceOnlyError(
        `only queries over interface atoms can be answered on ${where}; \`${lits.map((l) => l.text).join(', ')}\` mentions other atoms`,
      );
    }
    if (this.table && lits.every((l) => l.atom !== undefined)) {
      this.lookups++;
      const holds = (l: GLit, row: Set<string>) => row.has(l.atom!) === (l.positive !== l.negate);
      const row = this.table.find((r) => lits.every((l) => holds(l, r.set)));
      o = { value: row !== undefined, via: 'table', ...(row ? { witness: row.atoms } : {}) };
    } else o = await this.solve(lits);
    this.memo.set(key, o);
    return o;
  }

  /** The quantified reading (spec §7): one quantified decision, within its own call budget. */
  private async qsat(lits: GLit[], display: string): Promise<Outcome> {
    const hit = this.memo.get(display);
    if (hit) return hit;
    this.queries++;
    if (this.tableOnly) {
      const where = this.tableOnly === 'abstract' ? 'the abstract side of a composite' : 'a stub';
      throw new InterfaceOnlyError(
        `\`qsat\` needs the facts of the gadget and cannot be answered on ${where}`,
      );
    }
    if (this.solverCalls >= this.limits.propertyCalls)
      throw new LimitError(
        `more than ${this.limits.propertyCalls} solver calls (the property limit)`,
      );
    const parts = (this.quantified ??= quantifiedParts(this.base, this.problem));
    const query = queryLines(lits.map((l) => ({ text: l.text })));
    const check: ProgramPart = {
      lines: [...parts.check.lines, ...query],
      origins: [
        ...parts.check.origins,
        ...query.map(() => ({
          kind: 'generated' as const,
          label: `query ${display}`,
          block: this.block,
        })),
      ],
    };
    const record: SolverCall[] = [];
    const r = await decideQuantified(this.problem, parts.instance, this.engine, {
      check,
      consts: this.base.consts,
      timeoutMs: this.limits.explicitTimeoutMs,
      budget: this.limits.quantifiedCalls,
      block: this.block,
      record,
      ...(this.signal ? { signal: this.signal } : {}),
    });
    this.solverCalls += r.stats.calls;
    this.calls.push(...record.map((c) => ({ ...c, label: `${display}: ${c.label}` })));
    this.diagnostics.push(...r.diagnostics);
    if (r.answer === 'error') throw new EvalError(`${display}: ${r.message ?? 'error'}`);
    if (r.answer === 'unknown') throw new LimitError(`${display}: ${r.message ?? 'no result'}`);
    const o: Outcome = {
      value: r.answer === 'yes',
      via: 'solver',
      ...(r.answer === 'yes' && r.move ? { witness: r.move.atoms } : {}),
    };
    this.memo.set(display, o);
    return o;
  }

  private async forced(lits: GLit[], display: string): Promise<Outcome> {
    const hit = this.memo.get(display);
    if (hit) return hit;
    let o: Outcome = { value: true, via: 'table' };
    for (const l of lits) {
      const v = await this.sat([{ ...l, negate: !l.negate }]);
      if (v.via === 'solver') o.via = 'solver';
      if (v.value) {
        o = { value: false, via: v.via, ...(v.witness ? { witness: v.witness } : {}) };
        break;
      }
    }
    if (lits.length === 0) o = { value: true, via: 'table' };
    this.memo.set(display, o);
    return o;
  }

  private async solve(lits: GLit[]): Promise<Outcome> {
    if (this.solverCalls >= this.limits.propertyCalls)
      throw new LimitError(
        `more than ${this.limits.propertyCalls} solver calls (the property limit)`,
      );
    this.solverCalls++;
    const label = `sat(${lits.map((l) => (l.negate ? `not (${l.text})` : l.text)).join(', ')})`;
    const program = assembleQuery(
      this.base,
      lits.map((l) => ({ text: l.text, ...(l.negate ? { negate: true } : {}) })),
      this.problem.witnessSig,
      `query ${label}`,
      this.block,
    );
    const request = {
      program: program.text,
      consts: program.consts,
      models: 1,
      timeoutMs: this.limits.explicitTimeoutMs,
    };
    const r = await this.engine.solve(request, this.signal);
    const diags = mapDiagnostics(program, r.diagnostics, this.block);
    this.diagnostics.push(...diags.filter((d) => d.severity !== 'info'));
    if (r.status === 'error') {
      this.calls.push({ label, program, request, outcome: { kind: 'none', status: 'error' } });
      throw new EvalError(`clingo reported an error in the query ${label}`);
    }
    if (r.status === 'unknown') {
      this.calls.push({ label, program, request, outcome: { kind: 'none', status: 'unknown' } });
      throw new LimitError(
        this.signal?.aborted
          ? 'cancelled'
          : `no result for ${label} within ${this.limits.explicitTimeoutMs / 1000} s`,
      );
    }
    const value = r.status === 'sat';
    this.calls.push({ label, program, request, outcome: { kind: 'query', satisfiable: value } });
    return {
      value,
      via: 'solver',
      ...(value ? { witness: canonicalRows([r.models[0] ?? []])[0] ?? [] } : {}),
    };
  }

  /** The falsifying binding of the outermost universal prefix, and the queries under it. */
  async counterexample(f0: Formula): Promise<Counterexample> {
    let f = f0;
    let env = new Map<string, Term>();
    const binding: Counterexample['binding'] = [];
    while (f.f === 'quant' && f.q === 'forall') {
      let found: Map<string, Term> | undefined;
      for (const next of this.tuples(f.vars, f.domain, env)) {
        if (!(await this.formula(f.body, next))) {
          found = next;
          break;
        }
      }
      if (!found) break;
      for (const v of f.vars)
        binding.push({ variable: v.name, value: showTerm(found.get(v.name)!) });
      env = found;
      f = f.body;
    }
    const queries: QueryRecord[] = [];
    this.recording = queries;
    try {
      await this.formula(f, env);
    } catch (e) {
      // the report is best effort: a limit hit while completing it keeps what was found
      if (!(e instanceof LimitError || e instanceof EvalError)) throw e;
    } finally {
      this.recording = undefined;
    }
    return { binding, queries };
  }
}
