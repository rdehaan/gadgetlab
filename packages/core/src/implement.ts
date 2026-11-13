// `implement <stub> by <gadget> [with <stub port> -> <gadget port>, …].`
// (spec §5, "Stubs and top-down design"). The check: the implementation's
// relation, with its ports renamed to the stub's, equals the stub's exact
// contract. Both sides are restricted by the contract's `assuming`, as in a
// contract check. The implementation is represented by the relation that
// would stand in for it as a child (spec §4).
//
// Status propagation (spec §5): a result that used a stub's contract is
// Verified only if that stub is implemented and its `implement` check is
// Verified; otherwise it is "Verified, assuming stubs" with the list.
import {
  assembleContract,
  INTERFACE_SHOW,
  ProgramBuilder,
  sortFacts,
  tableLines,
  type AssembledProgram,
} from './assemble';
import { relOptions, representativeRelation } from './compose';
import type { ContractDiff } from './contract';
import {
  getBlock,
  type Contract,
  type Gadget,
  type Implement,
  type ProjectDiagnostic,
} from './model';
import {
  ComposeError,
  implementationOf,
  memo,
  problemOfGadget,
  stubContract,
  type ComposeContext,
} from './parts';
import {
  canonicalRows,
  diffRelations,
  relationCall,
  type Relation,
  type SolverCall,
} from './relation';
import { parseTerm, showTerm } from './term';

export interface ImplementResult {
  status: 'verified' | 'refuted' | 'error' | 'unknown';
  message?: string;
  /** The implementation's relation, renamed to the stub's ports, under `assuming`. */
  realised?: Relation;
  /** The stub's contract under `assuming`. */
  allowed?: Relation;
  diff?: ContractDiff;
  /** Stubs used by the implementation's relation whose contracts are taken on trust. */
  stubs: string[];
  calls: SolverCall[];
  diagnostics: ProjectDiagnostic[];
  timeMs: number;
}

/** The gadget port that stands for each stub port, or an error message. */
export function portMapping(
  stub: Gadget,
  gadget: Gadget,
  impl: Implement,
): Map<string, string> | string {
  const map = new Map<string, string>();
  for (const p of stub.ports)
    map.set(p.key, impl.renaming.find((r) => r.from === p.key)?.to ?? p.key);
  const gadgetPorts = new Set(gadget.ports.map((p) => p.key));
  const images = [...map.values()];
  const missing = [...map].filter(([, g]) => !gadgetPorts.has(g));
  if (missing.length)
    return `gadget \`${gadget.name}\` has no port ${missing.map(([s, g]) => `\`${g}\` (for stub port \`${s}\`)`).join(', ')}`;
  const dup = images.find((g, k) => images.indexOf(g) !== k);
  if (dup) return `two stub ports map to the same gadget port \`${dup}\``;
  const extra = gadget.ports.map((p) => p.key).filter((g) => !images.includes(g));
  if (extra.length)
    return `gadget \`${gadget.name}\` has ports that the stub \`${stub.name}\` lacks: ${extra.map((x) => `\`${x}\``).join(', ')}`;
  return map;
}

/** Renames `state(P, V)` atoms by a port map; other atoms are kept. */
export function renameRows(rows: string[][], rename: Map<string, string>): string[][] {
  return canonicalRows(
    rows.map((row) =>
      row.map((a) => {
        const t = parseTerm(a);
        if (t.t === 'fun' && t.name === 'state' && t.args.length === 2) {
          const to = rename.get(showTerm(t.args[0]!));
          if (to !== undefined) return `state(${to},${showTerm(t.args[1]!)})`;
        }
        return a;
      }),
    ),
  );
}

/** A relation table of a gadget's ports, filtered by a contract's `assuming`. */
export function assembleFiltered(
  ctx: ComposeContext,
  stub: Gadget,
  contract: Contract,
  rows: string[][],
): AssembledProgram {
  const problem = problemOfGadget(ctx.project, stub);
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  b.generated(
    `port facts of ${stub.name}`,
    stub.ports.map((p) => `port(${p.key}).`).join(' '),
    stub.name,
  );
  b.generated(
    `renamed relation of the implementation of ${stub.name}`,
    tableLines(rows),
    stub.name,
  );
  const assume = contract.subs.find((s) => s.name === 'assuming');
  if (assume) b.sub(contract, assume);
  b.generated('interface projection', INTERFACE_SHOW);
  return b.build();
}

/** Checks an `implement` statement. */
export function checkImplement(impl: Implement, ctx: ComposeContext): Promise<ImplementResult> {
  return memo(ctx, `implement:${impl.stub.name}:${impl.gadget.name}`, () => run(impl, ctx));
}

async function run(impl: Implement, ctx: ComposeContext): Promise<ImplementResult> {
  const started = performance.now();
  const calls: SolverCall[] = [];
  const diagnostics: ProjectDiagnostic[] = [];
  const done = (
    r: Omit<ImplementResult, 'calls' | 'diagnostics' | 'timeMs' | 'stubs'> & { stubs?: string[] },
  ) => ({
    stubs: [],
    ...r,
    calls,
    diagnostics,
    timeMs: performance.now() - started,
  });
  const { project } = ctx;
  const stub = getBlock(project, impl.stub.name, 'gadget');
  const gadget = getBlock(project, impl.gadget.name, 'gadget');
  if (!stub || stub.variant !== 'stub' || !gadget)
    return done({ status: 'error', message: 'the stub or the gadget is missing' });
  const contract = stubContract(project, stub);
  if (!contract)
    return done({ status: 'error', message: `stub \`${stub.name}\` has no \`exact\` contract` });
  const map = portMapping(stub, gadget, impl);
  if (typeof map === 'string') return done({ status: 'error', message: map });
  const inverse = new Map([...map].map(([s, g]) => [g, s]));
  let rep;
  try {
    rep = await representativeRelation(gadget, {}, ctx, [stub.name]);
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    diagnostics.push(...e.diagnostics);
    return done({ status: e.status, message: `the implementation: ${e.message}` });
  }
  calls.push(
    relationCall('implementation relation', rep.side.program, rep.result, relOptions(ctx)),
  );
  const renamed = renameRows(rep.relation.rows, inverse);
  const rProgram = assembleFiltered(ctx, stub, contract, renamed);
  const sProgram = assembleContract(project, contract);
  const ports = stub.ports.map((p) => p.key);
  const [r, s] = await Promise.all([
    ctx.relations.get(rProgram, ports, impl.name, ctx.engine, relOptions(ctx)),
    ctx.relations.get(sProgram, ports, impl.name, ctx.engine, relOptions(ctx)),
  ]);
  calls.push(relationCall('realised relation', rProgram, r, relOptions(ctx)));
  calls.push(relationCall('allowed relation', sProgram, s, relOptions(ctx)));
  diagnostics.push(...r.diagnostics, ...s.diagnostics);
  for (const [side, x] of [
    ['the implementation', r],
    ['the contract', s],
  ] as const) {
    if (x.status !== 'ok') return done({ status: x.status, message: `${side}: ${x.message}` });
  }
  const { onlyR, onlyS } = diffRelations(r.relation!, s.relation!);
  const holds = onlyR.length === 0 && onlyS.length === 0;
  return done({
    status: holds ? 'verified' : 'refuted',
    realised: r.relation!,
    allowed: s.relation!,
    diff: { notAllowed: onlyR, notRealisable: onlyS },
    stubs: rep.stubs,
    ...(holds
      ? {}
      : { message: `${onlyR.length} rows not allowed, ${onlyS.length} not realisable` }),
  });
}

/**
 * The stubs among `stubs` whose contracts are taken on trust: those without
 * an `implement` statement, and those whose `implement` check is not Verified.
 */
export async function trustedStubs(
  stubs: string[],
  ctx: ComposeContext,
  seen: Set<string> = new Set(),
): Promise<string[]> {
  const out: string[] = [];
  for (const s of stubs) {
    if (seen.has(s)) continue;
    seen.add(s);
    const impl = implementationOf(ctx.project, s);
    if (!impl) {
      out.push(s);
      continue;
    }
    const r = await checkImplement(impl, ctx);
    if (r.status !== 'verified') out.push(s);
    else for (const t of await trustedStubs(r.stubs, ctx, seen)) if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** The message that goes with "Verified, assuming stubs". */
export function assumingMessage(stubs: string[], ctx: ComposeContext): string {
  const why = stubs.map((s) =>
    implementationOf(ctx.project, s) ? `\`${s}\` (its implementation is not verified)` : `\`${s}\``,
  );
  return `assuming stubs: ${why.join(', ')}`;
}
