// The semantics of a gadget of any variant, as "sides" (spec §2, §4, §5):
//
// - a concrete gadget has one side, `concrete`: its own relation program;
// - a stub has one side, `contract`: its single exact contract, restricted
//   by that contract's `assuming`;
// - a composite has an `abstract` side (children replaced by their relations)
//   and a `concrete` side (the flattened facts), as its `mode` selects.
//
// The relation that stands in for a gadget as a child follows spec §4: a
// concrete gadget's own relation; a composite's abstract relation if its
// mode includes abstract, its concrete relation otherwise; a stub's contract.
// Each side records the stubs whose contracts it used.
import { assembleContract, assembleGadget, type AssembledProgram, type Assuming } from './assemble';
import { assembleAbstract, SELF, selfChild, TableIds, type AbstractChild } from './abstract';
import { assembleFlattened, flatten, type Flattened } from './flatten';
import { paramValues } from './ground';
import type { Gadget } from './model';
import { ComposeError, groundParts, memo, stubContract, type ComposeContext } from './parts';
import {
  diffRelations,
  relationCall,
  type Relation,
  type RelationOptions,
  type RelationResult,
  type SolverCall,
} from './relation';
import { fun, showTerm } from './term';

export type SideName = 'concrete' | 'abstract' | 'contract';

export interface Side {
  name: SideName;
  program: AssembledProgram;
  ports: string[];
  /** Only interface-only queries can be answered (spec §4): stubs and abstract sides. */
  interfaceOnly: boolean;
  /** The stubs whose contracts this side uses, directly or through children. */
  stubs: string[];
  /** For a flattened composite: the flattened facts and provenance. */
  flat?: Flattened;
}

/** A side that cannot be built, such as the concrete side of a composite of unimplemented stubs. */
export interface Unavailable {
  name: SideName;
  message: string;
  stubs?: string[];
}

export function relOptions(ctx: ComposeContext): RelationOptions {
  return {
    rowLimit: ctx.limits.tableRows,
    timeoutMs: ctx.limits.explicitTimeoutMs,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  };
}

/** The sides of a composite that its mode selects: `both` gives abstract and concrete. */
export function compositeModes(g: Gadget): ('abstract' | 'concrete')[] {
  return g.mode === 'both' ? ['abstract', 'concrete'] : [g.mode];
}

/** The side that stands in for a gadget as a child (spec §4). */
export function representativeSide(g: Gadget): SideName {
  if (g.variant === 'concrete') return 'concrete';
  if (g.variant === 'stub') return 'contract';
  return g.mode === 'concrete' ? 'concrete' : 'abstract';
}

/**
 * Builds the sides of a gadget: all of them (`which = 'all'`), or the one
 * that stands in for it as a child. `assuming` adds the constraints of a
 * property or contract to every side.
 */
export async function gadgetSides(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
  opts: { assuming?: Assuming; which?: 'all' | 'representative'; stack?: string[] } = {},
): Promise<{ sides: Side[]; unavailable: Unavailable[] }> {
  const { project } = ctx;
  const values = paramValues(g, params);
  const ports = g.ports.map((p) => p.key);
  if (g.variant === 'concrete') {
    const base = assembleGadget(project, g, opts.assuming);
    const program = { ...base, consts: { ...base.consts, ...values } };
    return {
      sides: [{ name: 'concrete', program, ports, interfaceOnly: false, stubs: [] }],
      unavailable: [],
    };
  }
  if (g.variant === 'stub') {
    const contract = stubContract(project, g);
    if (!contract) throw new ComposeError(`stub \`${g.name}\` has no \`exact\` contract`);
    const program = assembleContract(project, contract, opts.assuming);
    return {
      sides: [{ name: 'contract', program, ports, interfaceOnly: true, stubs: [g.name] }],
      unavailable: [],
    };
  }
  const stack = opts.stack ?? [];
  if (stack.includes(g.name))
    throw new ComposeError(
      `composite \`${g.name}\` contains itself: ${[...stack, g.name].join(' → ')}`,
    );
  const modes =
    opts.which === 'representative'
      ? [representativeSide(g) as 'abstract' | 'concrete']
      : compositeModes(g);
  const sides: Side[] = [];
  const unavailable: Unavailable[] = [];
  for (const mode of modes) {
    if (mode === 'abstract') {
      const { program, stubs } = await buildAbstract(g, values, ctx, opts.assuming, [
        ...stack,
        g.name,
      ]);
      sides.push({ name: 'abstract', program, ports, interfaceOnly: true, stubs });
      continue;
    }
    try {
      const flat = await flatten(g, values, ctx, stack);
      const program = assembleFlattened(ctx, g, flat, values, opts.assuming);
      sides.push({ name: 'concrete', program, ports, interfaceOnly: false, stubs: [], flat });
    } catch (e) {
      if (!(e instanceof ComposeError) || !e.stubs || opts.which === 'representative') throw e;
      unavailable.push({ name: 'concrete', message: e.message, stubs: e.stubs });
    }
  }
  return { sides, unavailable };
}

/** The abstract program of a composite, and the stubs its children's relations rely on. */
export async function buildAbstract(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
  assuming: Assuming | undefined,
  stack: string[],
): Promise<{ program: AssembledProgram; stubs: string[]; children: AbstractChild[] }> {
  const parts = await groundParts(g, params, ctx);
  const ids = new TableIds();
  const children: AbstractChild[] = [];
  const stubs = new Set<string>();
  for (const place of parts.places) {
    const rep = await representativeRelation(place.gadget, place.params, ctx, stack);
    for (const s of rep.stubs) stubs.add(s);
    children.push({
      inst: place.inst,
      table: ids.id(place.gadget.name, place.params),
      relation: rep.relation,
    });
  }
  const self = await selfChild(g, params, parts, ctx);
  if (self) {
    const r = await ctx.relations.get(
      self.program,
      self.ports.map(showTerm),
      g.name,
      ctx.engine,
      relOptions(ctx),
    );
    if (r.status !== 'ok')
      throw new ComposeError(
        `the own facts of \`${g.name}\` (the \`self\` child): ${r.message}`,
        r.status,
        r.diagnostics,
      );
    children.push({ inst: fun(SELF), table: 'gl_self', relation: r.relation! });
  }
  const program = assembleAbstract(ctx, g, parts, children, self, params, assuming);
  return { program, stubs: [...stubs].sort(), children };
}

export interface Representative {
  side: Side;
  relation: Relation;
  stubs: string[];
  result: RelationResult;
}

/** The relation that stands in for a gadget as a child, with the stubs it relies on. */
export function representativeRelation(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
  stack: string[] = [],
): Promise<Representative> {
  if (stack.includes(g.name))
    throw new ComposeError(
      `composite \`${g.name}\` contains itself: ${[...stack, g.name].join(' → ')}`,
    );
  const values = paramValues(g, params);
  return memo(ctx, `rep:${g.name}:${JSON.stringify(values)}`, async () => {
    const { sides } = await gadgetSides(g, values, ctx, { which: 'representative', stack });
    const side = sides[0]!;
    const result = await ctx.relations.get(
      side.program,
      side.ports,
      g.name,
      ctx.engine,
      relOptions(ctx),
    );
    if (result.status !== 'ok')
      throw new ComposeError(`\`${g.name}\`: ${result.message}`, result.status, result.diagnostics);
    return { side, relation: result.relation!, stubs: side.stubs, result };
  });
}

/** The relations of a composite's sides and, in mode `both`, the refinement check. */
export interface CompositeResult {
  status: 'verified' | 'refuted' | 'ok' | 'error' | 'unknown';
  message?: string;
  /** By side name. */
  relations: Partial<Record<'abstract' | 'concrete', Relation>>;
  /** The relation that stands in for the composite (spec §4). */
  relation?: Relation;
  unavailable: Unavailable[];
  /** Rows only in the abstract and only in the concrete relation. */
  refinement?: { onlyAbstract: string[][]; onlyConcrete: string[][] };
  stubs: string[];
  calls: SolverCall[];
  diagnostics: RelationResult['diagnostics'];
  timeMs: number;
}

/** Computes a composite's relations and runs its refinement check (spec §5). */
export async function compositeRelations(g: Gadget, ctx: ComposeContext): Promise<CompositeResult> {
  const started = performance.now();
  const base = {
    relations: {},
    unavailable: [] as Unavailable[],
    stubs: [] as string[],
    calls: [] as SolverCall[],
    diagnostics: [] as RelationResult['diagnostics'],
  };
  let built: { sides: Side[]; unavailable: Unavailable[] };
  try {
    built = await gadgetSides(g, {}, ctx);
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return {
      ...base,
      status: e.status,
      message: e.message,
      diagnostics: e.diagnostics,
      timeMs: performance.now() - started,
    };
  }
  const relations: CompositeResult['relations'] = {};
  const calls: SolverCall[] = [];
  const diagnostics: RelationResult['diagnostics'] = [];
  let failure: { status: 'error' | 'unknown'; message: string } | undefined;
  for (const side of built.sides) {
    const r = await ctx.relations.get(
      side.program,
      side.ports,
      g.name,
      ctx.engine,
      relOptions(ctx),
    );
    calls.push(relationCall(`${side.name} relation`, side.program, r, relOptions(ctx)));
    diagnostics.push(...r.diagnostics);
    if (r.status === 'ok') relations[side.name as 'abstract' | 'concrete'] = r.relation!;
    else failure ??= { status: r.status, message: `${side.name} side: ${r.message}` };
  }
  const stubs = built.sides.find((s) => s.name === 'abstract')?.stubs ?? [];
  const rep = relations[representativeSide(g) as 'abstract' | 'concrete'];
  const out = {
    ...base,
    relations,
    ...(rep ? { relation: rep } : {}),
    unavailable: built.unavailable,
    stubs,
    calls,
    diagnostics,
  };
  const timeMs = performance.now() - started;
  if (failure) return { ...out, ...failure, timeMs };
  if (g.mode === 'abstract')
    return { ...out, status: 'ok', message: 'abstract, unrefined', timeMs };
  if (g.mode === 'concrete') return { ...out, status: 'ok', timeMs };
  if (!relations.concrete) {
    const u = built.unavailable[0];
    return {
      ...out,
      status: 'ok',
      message: `not refined: ${u?.message ?? 'the concrete side is unavailable'}`,
      timeMs,
    };
  }
  const { onlyR, onlyS } = diffRelations(relations.abstract!, relations.concrete);
  const refinement = { onlyAbstract: onlyR, onlyConcrete: onlyS };
  const holds = onlyR.length === 0 && onlyS.length === 0;
  return {
    ...out,
    refinement,
    status: holds ? 'verified' : 'refuted',
    message: holds
      ? `abstract and concrete relations agree, ${relations.concrete.rows.length} rows each`
      : `refinement fails: ${onlyR.length} rows only in the abstract relation, ${onlyS.length} only in the concrete relation`,
    timeMs,
  };
}
