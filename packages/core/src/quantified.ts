// The quantified solver (spec §7). A problem with blocks Q1 B1, …, Qk Bk and
// a check C is decided by nested solving behind the engine interface:
//
// 1. Existential level: enumerate the answer sets of the block under the
//    current context; succeed on the first that makes the rest true.
// 2. Universal level: look for an answer set that makes the rest false;
//    succeed if there is none.
// 3. Shortcut for a final universal level with a deterministic check: every
//    integrity constraint `:- B.` of the check becomes `gl_viol :- B.`, and
//    one call of the block with the check and `:- not gl_viol.` looks for a
//    counterexample.
// 4. Results are memoised on the projected context, and the decision stops at
//    the call budget with the answer `unknown`.
//
// The context of a level is the instance plus the atoms the earlier blocks
// passed on. A block passes on the atoms of the predicates its rules define,
// projected onto those a later block names.
import type { AspEngine, SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import {
  mapDiagnostics,
  ProgramBuilder,
  sortFacts,
  type AssembledProgram,
  type ProgramPart,
} from './assemble';
import { DEFAULT_LIMITS } from './limits';
import type { Problem, ProjectDiagnostic, SubBlock } from './model';
import type { SolverCall } from './relation';
import { maskTrivia } from './source';
import { isDeterministic, splitStatements } from './statements';

export type Quantifier = 'exists' | 'forall';

export interface QuantifiedOptions {
  /** Added to the check: the observe rules, `assuming` and query of a `qsat`. */
  check?: ProgramPart;
  consts?: Record<string, number>;
  /** Timeout per solver call (ms). */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Solver calls allowed for this decision. */
  budget?: number;
  /** False forces nested enumeration where the shortcut would apply. */
  shortcut?: boolean;
  /** Keeps the solver calls for check export (the first `RECORD_LIMIT`). */
  record?: SolverCall[];
  /** The block that clingo messages without a position are reported on. */
  block?: string;
}

/** The outermost block's answer set that decided the instance, on the witness signature. */
export interface QuantifiedMove {
  quantifier: Quantifier;
  atoms: string[];
}

export interface QuantifiedResult {
  answer: 'yes' | 'no' | 'unknown' | 'error';
  /** Why the answer is unknown, or what went wrong. */
  message?: string;
  /** For `unknown`: the call budget ran out, a call timed out, or the run was cancelled. */
  reason?: 'budget' | 'timeout' | 'cancelled';
  /**
   * A winning move of a leading `exists` block on a yes-instance, or a
   * counterexample of a leading `forall` block on a no-instance.
   */
  move?: QuantifiedMove;
  stats: { calls: number; memoHits: number; shortcut: boolean };
  diagnostics: ProjectDiagnostic[];
}

/** How many solver calls of one decision a check export keeps. */
export const RECORD_LIMIT = 200;

const FIRST_CHUNK = 32;

class Stop extends Error {
  constructor(
    readonly answer: 'unknown' | 'error',
    message: string,
    readonly reason?: QuantifiedResult['reason'],
  ) {
    super(message);
  }
}

/** The quantified blocks of a problem in order, and its check. */
export function quantifiedBlocks(problem: Problem): {
  levels: { quantifier: Quantifier; sub: SubBlock }[];
  check: SubBlock | undefined;
} {
  return {
    levels: problem.subs
      .filter((s) => s.name === 'exists' || s.name === 'forall')
      .map((sub) => ({ quantifier: sub.name as Quantifier, sub })),
    check: problem.subs.find((s) => s.name === 'check'),
  };
}

const subPart = (problem: Problem, sub: SubBlock): ProgramPart =>
  new ProgramBuilder().sub(problem, sub).asPart();

const textOf = (part: ProgramPart) => part.lines.join('\n');

function analyse(part: ProgramPart) {
  const text = textOf(part);
  const { masked } = maskTrivia(text);
  return { text, masked, statements: splitStatements(text, masked) };
}

/** True if the shortcut of spec §7 applies to a check (with what a query adds to it). */
export function shortcutApplies(parts: ProgramPart[]): boolean {
  return parts.every((p) => {
    const a = analyse(p);
    return isDeterministic(a.statements, a.masked);
  });
}

/** Rewrites every integrity constraint `:- B.` of a part into `gl_viol :- B.` */
export function violationPart(part: ProgramPart): ProgramPart {
  const a = analyse(part);
  let text = a.text;
  for (const st of [...a.statements].reverse())
    if (st.kind === 'constraint')
      text = `${text.slice(0, st.start)}gl_viol ${text.slice(st.start)}`;
  return { lines: text.split('\n'), origins: part.origins };
}

/**
 * The predicates a block passes on, as `#show` lines: those its rules define
 * and that `later` names (or the witness signature, for the first block).
 * Undefined if some head cannot be read; then every atom is passed on.
 */
function passedOn(part: ProgramPart, later: string, witness: Set<string>): string[] | undefined {
  const a = analyse(part);
  const preds = new Map<string, string>();
  for (const st of a.statements) {
    if (st.kind === 'directive' && st.directive !== 'const' && st.directive !== 'defined')
      return undefined;
    if (st.kind !== 'rule' && st.kind !== 'fact') continue;
    if (st.head.length === 0) return undefined;
    for (const h of st.head) {
      const named = new RegExp(`(?<![A-Za-z0-9_'])${h.name}(?![A-Za-z0-9_'])`).test(later);
      if (named || witness.has(h.name)) preds.set(`${h.name}/${h.arity}`, h.name);
    }
  }
  return ['#show.', ...[...preds.keys()].sort().map((p) => `#show ${p}.`)];
}

const predicateOf = (atom: string) => /^-?[^(]*/.exec(atom)![0].replace(/^-/, '');

/**
 * Decides an instance of a quantified problem. `instance` is the part every
 * level sees: the instance facts (for a gadget: its facts and port facts).
 */
export async function decideQuantified(
  problem: Problem,
  instance: ProgramPart,
  engine: AspEngine,
  opts: QuantifiedOptions = {},
): Promise<QuantifiedResult> {
  const { levels, check } = quantifiedBlocks(problem);
  const budget = opts.budget ?? DEFAULT_LIMITS.quantifiedCalls;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LIMITS.explicitTimeoutMs;
  const block = opts.block ?? problem.name;
  const stats = { calls: 0, memoHits: 0, shortcut: false };
  const diagnostics: ProjectDiagnostic[] = [];
  const seenDiag = new Set<string>();
  const result = (r: Omit<QuantifiedResult, 'stats' | 'diagnostics'>): QuantifiedResult => ({
    ...r,
    stats,
    diagnostics,
  });
  if (levels.length === 0 || !check)
    return result({
      answer: 'error',
      message: `problem \`${problem.name}\` has no quantified blocks with a \`check\``,
    });

  const blockParts = levels.map((l) => subPart(problem, l.sub));
  const checkParts = [subPart(problem, check), ...(opts.check ? [opts.check] : [])];
  const witness = new Set(problem.witnessSig.map((w) => w.name));
  const shows = blockParts.map((part, i) => {
    const later = [...blockParts.slice(i + 1), ...checkParts]
      .map((p) => maskTrivia(textOf(p)).masked)
      .join('\n');
    return passedOn(part, later, i === 0 ? witness : new Set());
  });
  const useShortcut =
    opts.shortcut !== false &&
    levels[levels.length - 1]!.quantifier === 'forall' &&
    shortcutApplies(checkParts);
  stats.shortcut = useShortcut;

  const defined = [...problem.instanceSig, ...problem.witnessSig]
    .map((d) => `#defined ${d.name}/${d.args.length}.`)
    .join(' ');
  /** The start of every program: sort facts, the instance and the context. */
  const start = (context: string[]): ProgramBuilder => {
    const b = new ProgramBuilder();
    b.generated(`sort facts of ${problem.name}`, sortFacts(problem) || '%', problem.name);
    if (defined) b.generated('declared predicates', defined, problem.name);
    b.part(instance);
    if (context.length)
      b.generated(
        'answer sets of the earlier blocks',
        context.map((a) => `${a}.`).join(' '),
        problem.name,
      );
    return b;
  };

  const solve = async (
    label: string,
    program: AssembledProgram,
    request: Omit<SolveRequest, 'program'>,
  ): Promise<SolveResult> => {
    if (opts.signal?.aborted) throw new Stop('unknown', 'cancelled', 'cancelled');
    if (stats.calls >= budget)
      throw new Stop(
        'unknown',
        `more than ${budget} solver calls (the limit for a quantified decision)`,
        'budget',
      );
    stats.calls++;
    const full: SolveRequest = {
      program: program.text,
      ...(opts.consts && Object.keys(opts.consts).length ? { consts: opts.consts } : {}),
      timeoutMs,
      ...request,
    };
    const r = await engine.solve(full, opts.signal);
    for (const d of mapDiagnostics(program, r.diagnostics, block)) {
      if (d.severity === 'info') continue;
      const key = `${d.file}:${d.line}:${d.col}:${d.message}`;
      if (seenDiag.has(key)) continue;
      seenDiag.add(key);
      diagnostics.push(d);
    }
    if (opts.record && opts.record.length < RECORD_LIMIT)
      opts.record.push({
        label,
        program,
        request: full,
        outcome:
          r.status === 'sat' || r.status === 'unsat'
            ? { kind: 'query', satisfiable: r.status === 'sat' }
            : { kind: 'none', status: r.status },
        exact: true,
      });
    if (r.status === 'error') {
      const d = diagnostics.find((x) => x.severity === 'error');
      throw new Stop('error', `clingo reported an error in ${label}${d ? `: ${d.message}` : ''}`);
    }
    if (r.status === 'unknown') {
      if (opts.signal?.aborted) throw new Stop('unknown', 'cancelled', 'cancelled');
      throw new Stop('unknown', `no result for ${label} within ${timeoutMs / 1000} s`, 'timeout');
    }
    return r;
  };

  const memo = new Map<string, boolean>();
  let move: QuantifiedMove | undefined;
  const setMove = (model: string[]) => {
    move = {
      quantifier: levels[0]!.quantifier,
      atoms: model.filter((a) => witness.has(predicateOf(a))).sort(),
    };
  };
  const name = (i: number) => `block ${i + 1} (${levels[i]!.quantifier})`;

  /** True iff the levels from `i` on hold under the context. */
  const holds = async (i: number, context: string[]): Promise<boolean> => {
    const key = `${i}|${context.join(' ')}`;
    const hit = memo.get(key);
    if (hit !== undefined) {
      stats.memoHits++;
      return hit;
    }
    let value: boolean;
    if (i === levels.length) {
      const b = start(context);
      for (const p of checkParts) b.part(p);
      b.generated('projection', '#show.');
      value = (await solve('the check', b.build(), { models: 1 })).status === 'sat';
    } else if (useShortcut && i === levels.length - 1) {
      const b = start(context).part(blockParts[i]!);
      for (const p of checkParts) b.part(violationPart(p));
      b.generated('shortcut: a violated check', '#defined gl_viol/0.\n:- not gl_viol.');
      b.generated('projection', (shows[i] ?? []).join(' ') || '%');
      const r = await solve(`${name(i)} with the check, looking for a counterexample`, b.build(), {
        models: 1,
      });
      value = r.status === 'unsat';
      if (!value && i === 0) setMove(r.models[0] ?? []);
    } else {
      const want = levels[i]!.quantifier === 'exists';
      const b = start(context).part(blockParts[i]!);
      b.generated('projection', (shows[i] ?? []).join(' ') || '%');
      const program = b.build();
      value = !want;
      for (let n = FIRST_CHUNK; ; n *= 4) {
        const r = await solve(`${name(i)}, up to ${n} answer sets`, program, {
          models: n,
          project: true,
        });
        let decided = false;
        // answer sets seen in an earlier, smaller chunk are answered by the memo
        for (const model of r.models) {
          const next = [...new Set([...context, ...model])].sort();
          if ((await holds(i + 1, next)) === want) {
            if (i === 0) setMove(model);
            decided = true;
            break;
          }
        }
        if (decided) {
          value = want;
          break;
        }
        if (r.status === 'unsat' || r.exhausted || r.models.length < n) break;
      }
    }
    memo.set(key, value);
    return value;
  };

  try {
    const yes = await holds(0, []);
    return result({ answer: yes ? 'yes' : 'no', ...(move ? { move } : {}) });
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return result({
      answer: e.answer,
      message: e.message,
      ...(e.reason ? { reason: e.reason } : {}),
    });
  }
}

/** The instance part of a set of ground facts. */
export function factsPart(facts: string[], label: string, block?: string): ProgramPart {
  return new ProgramBuilder()
    .generated(label, facts.map((f) => `${f}.`).join('\n') || '%', block)
    .asPart();
}
