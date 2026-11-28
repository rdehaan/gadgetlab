// Explanations of unrealisable interface states (M20, FUTURE.md priority 7
// and spec §13): why does no solution of a gadget take this row? The answer
// is a smallest set of the gadget's facts that already rules the row out.
//
// The row is unrealisable when the gadget's program, with the row required
// exactly (every atom of the row holds, no other interface atom does), has no
// answer set. Facts are then removed while that stays so: first elements
// other than ports, each with every fact it occurs in, then single facts
// other than the kind facts of the elements that remain. What is left is a
// set of facts that rules the row out on its own and in which every fact is
// needed (removing any one of them makes the row realisable): a minimal
// explanation, though not necessarily the smallest one. With no facts left,
// the encoding and the observe rules rule the row out by themselves.
import type { AspEngine } from '@gadgetlab/engine/api';
import {
  declareInstance,
  defaultObserveRules,
  fragmentSubs,
  ProgramBuilder,
  sortFacts,
  type Assuming,
} from './assemble';
import { groundFacts, type GroundFact } from './ground';
import { getBlock, type Gadget, type Project } from './model';
import { parseTerm, showTerm } from './term';

export interface Explanation {
  /** `explained`: the facts below rule the row out; `realisable`: the row is not ruled out. */
  status: 'explained' | 'realisable' | 'unknown' | 'error';
  message: string;
  /** The facts that rule the row out; every one is needed. */
  facts: string[];
  /** Their elements, ports included. */
  elements: string[];
  /** The gadget's facts in all. */
  total: number;
  solverCalls: number;
}

export interface ExplainOptions {
  /** The contract's or property's `assuming`, which restricts the solutions considered. */
  assuming?: Assuming;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** The program: the gadget with these facts instead of its own, and the row required exactly. */
function rowProgram(
  project: Project,
  gadget: Gadget,
  facts: string[],
  requirement: string[],
  assuming?: Assuming,
): string {
  const problem = getBlock(project, gadget.problem.name, 'problem')!;
  const b = new ProgramBuilder();
  b.generated('sort facts', sortFacts(problem), problem.name);
  declareInstance(b, problem);
  for (const sub of fragmentSubs(problem)) b.sub(problem, sub);
  b.generated('facts kept', facts.map((f) => `${f}.`).join('\n') || '%', gadget.name);
  b.generated('port facts', gadget.ports.map((p) => `port(${p.key}).`).join(' '), gadget.name);
  const observe = [problem, gadget].flatMap((x) =>
    x.subs.filter((s) => s.name === 'observe').map((s) => [x, s] as const),
  );
  if (observe.length) for (const [x, s] of observe) b.sub(x, s);
  else b.generated('default observe rules', defaultObserveRules(problem), problem.name);
  const assume = assuming?.subs.find((s) => s.name === 'assuming');
  if (assuming && assume) b.sub(assuming, assume);
  b.generated('what is asked for', [...requirement, '#show.'].join('\n'));
  return b.build(Object.fromEntries(gadget.params.map((p) => [p.name, p.value]))).text;
}

/** The lines that require an interface state exactly: its atoms hold, and no other interface atom. */
export function rowRequirement(row: string[]): string[] {
  return [
    '#defined state/2. #defined summary/2.',
    ...row.map((a) => `gl_want(${a}).`),
    '#defined gl_want/1.',
    'gl_has(state(P,V)) :- state(P,V).',
    'gl_has(summary(K,V)) :- summary(K,V).',
    ':- gl_want(A), not gl_has(A).',
    ':- gl_has(A), not gl_want(A).',
  ];
}

/** The literals of a ground `sat(L1, …, Ln)` query, or undefined for another query. */
export function satLiterals(query: string): string[] | undefined {
  const m = /^\s*sat\s*\(([\s\S]*)\)\s*$/.exec(query);
  if (!m) return undefined;
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  const body = m[1]!;
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      out.push(body.slice(start, k).trim());
      start = k + 1;
    }
  }
  if (body.trim()) out.push(body.slice(start).trim());
  return out;
}

/** Explains why a concrete gadget does not realise an interface state. */
export function explainRow(
  project: Project,
  gadget: Gadget,
  row: string[],
  engine: AspEngine,
  opts: ExplainOptions = {},
): Promise<Explanation> {
  return explain(project, gadget, rowRequirement(row), engine, opts, 'this state');
}

/** Explains why a false `sat(…)` query of a property has no solution on a concrete gadget. */
export function explainQuery(
  project: Project,
  gadget: Gadget,
  query: string,
  engine: AspEngine,
  opts: ExplainOptions = {},
): Promise<Explanation> {
  const literals = satLiterals(query);
  if (!literals)
    return Promise.resolve({
      status: 'error',
      message: 'only a false sat(…) query can be explained',
      facts: [],
      elements: [],
      total: 0,
      solverCalls: 0,
    });
  return explain(
    project,
    gadget,
    literals.map((l) => `:- not ${l}.`),
    engine,
    opts,
    'this query',
  );
}

async function explain(
  project: Project,
  gadget: Gadget,
  requirement: string[],
  engine: AspEngine,
  opts: ExplainOptions,
  what: string,
): Promise<Explanation> {
  const fail = (status: Explanation['status'], message: string): Explanation => ({
    status,
    message,
    facts: [],
    elements: [],
    total: 0,
    solverCalls: calls,
  });
  let calls = 0;
  if (gadget.variant !== 'concrete')
    return fail('error', 'only a concrete gadget can be explained by its facts');
  const problem = getBlock(project, gadget.problem.name, 'problem');
  if (!problem) return fail('error', `unknown problem \`${gadget.problem.name}\``);
  const ground = await groundFacts(project, gadget, engine, {
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (ground.status !== 'ok') return fail('error', ground.message ?? 'cannot ground the facts');
  const all = ground.facts.map((f: GroundFact) => f.key);
  const params = Object.fromEntries(gadget.params.map((p) => [p.name, p.value]));
  const consts = params;
  /** True if the row is unrealisable with these facts; undefined when the solver gave no answer. */
  const rules = async (facts: string[]): Promise<boolean | undefined> => {
    calls++;
    const r = await engine.solve(
      {
        program: rowProgram(project, gadget, facts, requirement, opts.assuming),
        models: 1,
        consts,
        ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
      },
      opts.signal,
    );
    if (r.status === 'unsat') return true;
    if (r.status === 'sat') return false;
    return undefined;
  };
  const elemsOf = (fact: string): string[] => {
    const t = parseTerm(fact);
    if (t.t !== 'fun') return [];
    const decl = problem.instanceSig.find(
      (d) => d.name === t.name && d.args.length === t.args.length,
    );
    return t.args.flatMap((a, k) => (decl?.args[k] === 'elem' ? [showTerm(a)] : []));
  };
  const isKind = (fact: string) => {
    const t = parseTerm(fact);
    return (
      t.t === 'fun' &&
      t.args.length === 1 &&
      problem.instanceSig.some(
        (d) => d.name === t.name && d.args.length === 1 && d.args[0] === 'elem',
      )
    );
  };
  const first = await rules(all);
  if (first === undefined) return fail('unknown', 'the solver gave no answer in time');
  if (!first)
    return {
      ...fail('realisable', `the gadget has a solution for ${what}: there is nothing to explain`),
      total: all.length,
    };
  const ports = new Set(gadget.ports.map((p) => p.key));
  let current = all;
  // 1. elements other than ports, with every fact they occur in
  const elements = [...new Set(all.flatMap(elemsOf))].filter((e) => !ports.has(e));
  for (const e of elements) {
    if (opts.signal?.aborted) return fail('unknown', 'cancelled');
    const f = current.filter((x) => !elemsOf(x).includes(e));
    if (f.length === current.length) continue;
    const r = await rules(f);
    if (r === undefined) return fail('unknown', 'the solver gave no answer in time');
    if (r) current = f;
  }
  // 2. single facts, but not the kind facts of the elements that remain
  for (const fact of [...current]) {
    if (opts.signal?.aborted) return fail('unknown', 'cancelled');
    if (isKind(fact)) continue;
    const f = current.filter((x) => x !== fact);
    const r = await rules(f);
    if (r === undefined) return fail('unknown', 'the solver gave no answer in time');
    if (r) current = f;
  }
  // 3. kind facts whose element no other kept fact needs
  for (const fact of [...current]) {
    if (!isKind(fact)) continue;
    const e = elemsOf(fact)[0]!;
    if (current.some((x) => x !== fact && elemsOf(x).includes(e))) continue;
    const f = current.filter((x) => x !== fact);
    const r = await rules(f);
    if (r === undefined) return fail('unknown', 'the solver gave no answer in time');
    if (r) current = f;
  }
  const core = current;
  const message =
    core.length === 0
      ? `no fact is needed: the encoding and the observe rules rule ${what} out by themselves (for example, a port state they never derive)`
      : `${core.length} of the ${all.length} facts already rule ${what} out, and none of them can be left out`;
  return {
    status: 'explained',
    message,
    facts: core,
    elements: [...new Set(core.flatMap(elemsOf))],
    total: all.length,
    solverCalls: calls,
  };
}
