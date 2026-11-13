// The `parts` block of a composite (spec §5, "The parts block"): a clingo
// program with exactly one answer set, from which the tool reads
//   place(G, I)               an instance named I of gadget G
//   glue((I1,P1), (I2,P2))    port P1 of I1 and port P2 of I2 are one element
//   expose((I,P), Q)          port P of I is port Q of the composite
//   param(I, K, V)            instance I gets value V for parameter K
// Grounding needs a solver call when `parts` holds rules. The checks that
// lint makes on ground facts (L06, L07, L08, L09) are repeated here on the
// ground atoms, because rules can only be checked once they are ground.
import type { AspEngine } from '@gadgetlab/engine/api';
import { mapDiagnostics, ProgramBuilder, sortFacts, type AssembledProgram } from './assemble';
import { paramValues } from './ground';
import { DEFAULT_LIMITS, type Limits } from './limits';
import { statementsOf } from './lint';
import {
  diagAt,
  getBlock,
  type Block,
  type Gadget,
  type Problem,
  type Project,
  type ProjectDiagnostic,
} from './model';
import { RelationCache } from './relation';
import { compareTerms, parseTerm, showTerm, type Term } from './term';

/** A composition step that cannot go on: an error, or Unknown (a limit or a cancel). */
export class ComposeError extends Error {
  constructor(
    message: string,
    readonly status: 'error' | 'unknown' = 'error',
    readonly diagnostics: ProjectDiagnostic[] = [],
    /** Set when the concrete side needs implementations of these stubs. */
    readonly stubs?: string[],
  ) {
    super(message);
  }
}

/**
 * What the composition steps of one check share: the engine, the limits,
 * the relations computed so far, and a memo of ground `parts` and `facts`.
 */
export interface ComposeContext {
  project: Project;
  engine: AspEngine;
  limits: Limits;
  signal?: AbortSignal;
  relations: RelationCache;
  memo: Map<string, Promise<unknown>>;
}

export function composeContext(
  project: Project,
  engine: AspEngine,
  opts: { limits?: Partial<Limits>; signal?: AbortSignal; relations?: RelationCache } = {},
): ComposeContext {
  return {
    project,
    engine,
    limits: { ...DEFAULT_LIMITS, ...opts.limits },
    ...(opts.signal ? { signal: opts.signal } : {}),
    relations: opts.relations ?? new RelationCache(),
    memo: new Map(),
  };
}

/** Runs `make` once per key within a context. */
export function memo<T>(ctx: ComposeContext, key: string, make: () => Promise<T>): Promise<T> {
  let p = ctx.memo.get(key) as Promise<T> | undefined;
  if (!p) {
    p = make();
    ctx.memo.set(key, p);
  }
  return p;
}

/** A port of a placed instance. */
export interface PortRef {
  inst: Term;
  port: Term;
}

export interface Placement {
  /** The instance name. */
  inst: Term;
  /** The instance name, printed. */
  key: string;
  gadget: Gadget;
  /** The child's parameter values: its defaults, overridden by `param/3`. */
  params: Record<string, number>;
}

export interface GroundParts {
  places: Placement[];
  glue: [PortRef, PortRef][];
  expose: { from: PortRef; to: Term }[];
  /** For a reduction: the facts F of its `out(F)` atoms, in term order. */
  out: Term[];
  program: AssembledProgram;
}

/**
 * What places gadgets: a composite through its `parts` block, or a reduction
 * through its `rules` block (spec §5 and §6). A reduction has no ports and
 * no `expose`, and builds its target problem.
 */
export interface Host {
  /** The block's name. */
  name: string;
  block: Block;
  sub: 'parts' | 'rules';
  /** The problem the placed gadgets must belong to. */
  problem: string;
  ports: { key: string; term: Term }[];
  /** Where the host's own facts are written, for messages: `facts` or `out`. */
  own: string;
}

export function gadgetHost(g: Gadget): Host {
  return {
    name: g.name,
    block: g,
    sub: 'parts',
    problem: g.problem.name,
    ports: g.ports,
    own: '`facts`',
  };
}

export const PARTS_SHOW = [
  '#defined place/2. #defined glue/2. #defined expose/2. #defined param/3.',
  '#show place/2. #show glue/2. #show expose/2. #show param/3.',
].join('\n');

/** The program that grounds `parts`: sort facts, port facts, the body, and the projection. */
export function assembleParts(project: Project, g: Gadget): AssembledProgram {
  const problem = getBlock(project, g.problem.name, 'problem');
  if (!problem) throw new ComposeError(`unknown problem \`${g.problem.name}\``);
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  b.generated(
    `port facts of ${g.name}`,
    '#defined port/1. ' + g.ports.map((p) => `port(${p.key}).`).join(' '),
    g.name,
  );
  const parts = g.subs.find((s) => s.name === 'parts');
  if (parts) b.sub(g, parts);
  b.generated('parts projection', PARTS_SHOW);
  return b.build(paramValues(g));
}

/** A diagnostic of a host, at its `parts` or `rules` sub-block. */
export function partsDiag(host: Host, code: string, message: string): ProjectDiagnostic {
  const g = host.block;
  const sub = g.subs.find((s) => s.name === host.sub);
  const span = sub ? sub.nameSpan : g.nameSpan;
  return diagAt(g.file, span.start, span.end, 'error', message, { code, block: g.name });
}

/** The atoms of `parts` read from the text, when every statement is a ground fact. */
function atomsFromText(g: Gadget, params: Record<string, number>): Term[] | undefined {
  const sub = g.subs.find((s) => s.name === 'parts');
  if (!sub) return [];
  const out: Term[] = [];
  for (const st of statementsOf(sub)) {
    if (st.kind !== 'fact') return undefined;
    for (const a of st.atoms!) {
      // a parameter name used as a value would need `-c`; let clingo do it
      if (mentions(a, params)) return undefined;
      out.push(a);
    }
  }
  return out;
}

function mentions(t: Term, params: Record<string, number>): boolean {
  if (t.t !== 'fun') return false;
  if (t.args.length === 0 && Object.hasOwn(params, t.name)) return true;
  return t.args.some((x) => mentions(x, params));
}

const isTuple2 = (t: Term | undefined): t is Extract<Term, { t: 'fun' }> =>
  t?.t === 'fun' && t.name === '' && t.args.length === 2;

/**
 * Grounds the `parts` block of a composite with the given parameter values
 * and reads its placements, glue and exposures. Throws a ComposeError with
 * lint codes when the answer set is not unique or names unknown things.
 */
export function groundParts(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
): Promise<GroundParts> {
  const values = paramValues(g, params);
  return memo(ctx, `parts:${g.name}:${JSON.stringify(values)}`, () => ground(g, values, ctx));
}

async function ground(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
): Promise<GroundParts> {
  const { project } = ctx;
  const program = assembleParts(project, g);
  let atoms = atomsFromText(g, params);
  if (!atoms) {
    const r = await ctx.engine.solve(
      {
        program: program.text,
        consts: params,
        models: 2,
        timeoutMs: ctx.limits.explicitTimeoutMs,
      },
      ctx.signal,
    );
    const diagnostics = mapDiagnostics(program, r.diagnostics, g.name).filter(
      (d) => d.severity !== 'info',
    );
    if (r.status === 'error')
      throw new ComposeError(
        `clingo reported an error in \`parts\` of \`${g.name}\``,
        'error',
        diagnostics,
      );
    if (r.status === 'unknown')
      throw new ComposeError(
        ctx.signal?.aborted ? 'cancelled' : `grounding \`parts\` of \`${g.name}\` timed out`,
        'unknown',
        diagnostics,
      );
    if (r.status === 'unsat' || r.models.length === 0) {
      const m = `\`parts\` of \`${g.name}\` has no answer set; it must have exactly one`;
      throw new ComposeError(m, 'error', [...diagnostics, partsDiag(gadgetHost(g), 'L06', m)]);
    }
    if (r.models.length > 1) {
      const m = `\`parts\` of \`${g.name}\` has several answer sets; it must have exactly one`;
      throw new ComposeError(m, 'error', [...diagnostics, partsDiag(gadgetHost(g), 'L06', m)]);
    }
    atoms = r.models[0]!.map(parseTerm);
  }
  return readParts(project, gadgetHost(g), atoms, program);
}

/**
 * Reads placements, glue, exposures, parameter values and `out` facts from
 * the ground atoms of a `parts` or `rules` block, with the checks of L07 and L08.
 */
export function readParts(
  project: Project,
  g: Host,
  atoms: Term[],
  program: AssembledProgram,
): GroundParts {
  const problems: ProjectDiagnostic[] = [];
  const fail = (code: string, m: string) => problems.push(partsDiag(g, code, m));
  const places = new Map<string, Placement>();
  const sorted = [...atoms].sort(compareTerms);
  for (const a of sorted) {
    if (a.t !== 'fun' || a.name !== 'place' || a.args.length !== 2) continue;
    const [gname, inst] = a.args as [Term, Term];
    const key = showTerm(inst);
    const name = gname.t === 'fun' && gname.args.length === 0 ? gname.name : showTerm(gname);
    const child = getBlock(project, name, 'gadget');
    if (!child) {
      fail('L07', `unknown gadget \`${name}\` in \`place(${name}, ${key})\``);
      continue;
    }
    if (child.problem.name !== g.problem) {
      fail(
        'L08',
        `gadget \`${name}\` belongs to problem \`${child.problem.name}\`, but \`${g.name}\` builds \`${g.problem}\``,
      );
      continue;
    }
    if (key === 'self') {
      fail(
        'L07',
        `\`self\` is reserved for the own facts of \`${g.name}\` and cannot name an instance`,
      );
      continue;
    }
    if (places.has(key)) {
      fail('L07', `instance \`${key}\` is placed twice`);
      continue;
    }
    places.set(key, { inst, key, gadget: child, params: paramValues(child) });
  }
  const portRef = (t: Term | undefined, what: string): PortRef | undefined => {
    if (!isTuple2(t)) {
      fail('L07', `\`${what}\` expects a pair (instance, port), not \`${t ? showTerm(t) : '?'}\``);
      return undefined;
    }
    const [inst, port] = t.args as [Term, Term];
    const p = places.get(showTerm(inst));
    if (!p) {
      fail('L07', `unknown instance \`${showTerm(inst)}\` in \`${what}\`; no \`place\` names it`);
      return undefined;
    }
    if (!p.gadget.ports.some((x) => x.key === showTerm(port))) {
      fail('L07', `gadget \`${p.gadget.name}\` has no port \`${showTerm(port)}\` (in \`${what}\`)`);
      return undefined;
    }
    return { inst, port };
  };
  const glue: [PortRef, PortRef][] = [];
  const expose: { from: PortRef; to: Term }[] = [];
  const out: Term[] = [];
  for (const a of sorted) {
    if (a.t !== 'fun') continue;
    if (a.name === 'out' && a.args.length === 1 && g.sub === 'rules') {
      out.push(a.args[0]!);
    } else if (a.name === 'glue' && a.args.length === 2) {
      const x = portRef(a.args[0], 'glue');
      const y = portRef(a.args[1], 'glue');
      if (x && y) glue.push([x, y]);
    } else if (a.name === 'expose' && a.args.length === 2 && g.sub === 'parts') {
      const x = portRef(a.args[0], 'expose');
      const q = a.args[1]!;
      if (!g.ports.some((p) => p.key === showTerm(q))) {
        fail('L07', `\`${showTerm(q)}\` is not a port of \`${g.name}\` (in \`expose\`)`);
        continue;
      }
      if (x) expose.push({ from: x, to: q });
    } else if (a.name === 'param' && a.args.length === 3) {
      const [inst, k, v] = a.args as [Term, Term, Term];
      const p = places.get(showTerm(inst));
      const key = showTerm(k);
      if (!p) {
        fail('L07', `unknown instance \`${showTerm(inst)}\` in \`param\`; no \`place\` names it`);
        continue;
      }
      if (!p.gadget.params.some((x) => x.name === key)) {
        fail('L07', `gadget \`${p.gadget.name}\` has no parameter \`${key}\``);
        continue;
      }
      if (v.t !== 'num') {
        fail(
          'L07',
          `parameter \`${key}\` of \`${showTerm(inst)}\` takes an integer, not \`${showTerm(v)}\``,
        );
        continue;
      }
      p.params = { ...p.params, [key]: v.v };
    }
  }
  if (problems.length) throw new ComposeError(problems[0]!.message, 'error', problems);
  return { places: [...places.values()], glue, expose, out, program };
}

/** The problem of a gadget, or a ComposeError. */
export function problemOfGadget(project: Project, g: Gadget): Problem {
  const p = getBlock(project, g.problem.name, 'problem');
  if (!p) throw new ComposeError(`unknown problem \`${g.problem.name}\``);
  return p;
}

/** The `implement` statement for a stub, if there is one. */
export function implementationOf(
  project: Project,
  stub: string,
): Extract<Project['blocks'][number], { kind: 'implement' }> | undefined {
  for (const b of project.blocks) if (b.kind === 'implement' && b.stub.name === stub) return b;
  return undefined;
}

/** The single `exact` contract of a stub (lint L10 ensures there is exactly one). */
export function stubContract(
  project: Project,
  stub: Gadget,
): Extract<Project['blocks'][number], { kind: 'contract' }> | undefined {
  for (const b of project.blocks)
    if (b.kind === 'contract' && b.gadget.name === stub.name && b.mode === 'exact') return b;
  return undefined;
}
