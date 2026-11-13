// Contract checks (spec §4, "Contracts"). A contract states what the
// interface relation R of a gadget is, by a `spec` program or an explicit
// `table`, as the set S of allowed interface states. Both sides are
// enumerated and compared as sets, under the contract's `assuming`
// constraints, which restrict R and S alike:
//   exact: R = S;  sound: R ⊆ S;  complete: R ⊇ S.
// Rows only in R are "realisable but not allowed"; rows only in S are
// "allowed but not realisable". Contracts are checked at the gadget's
// default parameter values (spec §3, "Parameters").
import type { AspEngine } from '@gadgetlab/engine/api';
import { assembleContract } from './assemble';
import { gadgetSides } from './compose';
import { assumingMessage, trustedStubs } from './implement';
import { ComposeError, composeContext, stubContract, type ComposeContext } from './parts';
import { DEFAULT_LIMITS, type Limits } from './limits';
import { getBlock, type Contract, type Project, type ProjectDiagnostic } from './model';
import {
  diffRelations,
  relationCall,
  RelationCache,
  type Relation,
  type SolverCall,
} from './relation';

export type ContractStatus =
  | 'verified'
  | 'verified-assuming-stubs'
  | 'refuted'
  | 'unknown'
  | 'error'
  | 'not-checked'
  /** The exact contract that defines a stub: it is the stub's relation, not a claim about it. */
  | 'ok';

export interface ContractDiff {
  /** Rows of R that S does not allow. They break `exact` and `sound`. */
  notAllowed: string[][];
  /** Rows of S that R does not realise. They break `exact` and `complete`. */
  notRealisable: string[][];
}

export interface ContractResult {
  status: ContractStatus;
  message?: string;
  mode: Contract['mode'];
  /** R, the gadget's relation under `assuming`. */
  realised?: Relation;
  /** S, the allowed states under `assuming`. */
  allowed?: Relation;
  diff?: ContractDiff;
  calls: SolverCall[];
  diagnostics: ProjectDiagnostic[];
  timeMs: number;
}

export interface ContractOptions {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  relations?: RelationCache;
  compose?: ComposeContext;
}

/**
 * Checks a contract against the relation that stands for its gadget (spec
 * §4): a concrete gadget's relation, a composite's abstract relation (its
 * concrete one in mode `concrete`), or a stub's defining contract.
 */
export async function checkContract(
  project: Project,
  contract: Contract,
  engine: AspEngine,
  opts: ContractOptions = {},
): Promise<ContractResult> {
  const started = performance.now();
  const base = { mode: contract.mode, calls: [] as SolverCall[], diagnostics: [] };
  const gadget = getBlock(project, contract.gadget.name, 'gadget');
  if (!gadget) return { ...base, status: 'error', message: 'the gadget is missing', timeMs: 0 };
  if (gadget.variant === 'stub' && stubContract(project, gadget) === contract)
    return { ...base, status: 'ok', message: `defines stub \`${gadget.name}\``, timeMs: 0 };
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const relations = opts.relations ?? new RelationCache();
  const relOpts = {
    rowLimit: limits.tableRows,
    timeoutMs: limits.explicitTimeoutMs,
    ...(opts.signal ? { signal: opts.signal } : {}),
  };
  const ctx =
    opts.compose ??
    composeContext(project, engine, {
      limits,
      relations,
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  const ports = gadget.ports.map((p) => p.key);
  let side;
  try {
    side = (await gadgetSides(gadget, {}, ctx, { assuming: contract, which: 'representative' }))
      .sides[0]!;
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
  const rProgram = side.program;
  const sProgram = assembleContract(project, contract);
  const [r, s] = await Promise.all([
    relations.get(rProgram, ports, contract.name, engine, relOpts),
    relations.get(sProgram, ports, contract.name, engine, relOpts),
  ]);
  const calls = [
    relationCall('realised relation', rProgram, r, relOpts),
    relationCall('allowed relation', sProgram, s, relOpts),
  ];
  const out = {
    mode: contract.mode,
    calls,
    diagnostics: [...r.diagnostics, ...s.diagnostics],
    ...(r.relation ? { realised: r.relation } : {}),
    ...(s.relation ? { allowed: s.relation } : {}),
  };
  const timeMs = performance.now() - started;
  for (const [side, x] of [
    ['the gadget', r],
    ['the contract', s],
  ] as const) {
    if (x.status === 'error')
      return { ...out, status: 'error', message: `${side}: ${x.message}`, timeMs };
  }
  for (const [side, x] of [
    ['the gadget', r],
    ['the contract', s],
  ] as const) {
    if (x.status === 'unknown')
      return { ...out, status: 'unknown', message: `${side}: ${x.message}`, timeMs };
  }
  const { onlyR, onlyS } = diffRelations(r.relation!, s.relation!);
  const diff = { notAllowed: onlyR, notRealisable: onlyS };
  const holds =
    contract.mode === 'exact'
      ? onlyR.length === 0 && onlyS.length === 0
      : contract.mode === 'sound'
        ? onlyR.length === 0
        : onlyS.length === 0;
  if (holds && side.stubs.length) {
    const trusted = await trustedStubs(side.stubs, ctx);
    if (trusted.length)
      return {
        ...out,
        status: 'verified-assuming-stubs',
        message: assumingMessage(trusted, ctx),
        diff,
        timeMs: performance.now() - started,
      };
  }
  return { ...out, status: holds ? 'verified' : 'refuted', diff, timeMs };
}
