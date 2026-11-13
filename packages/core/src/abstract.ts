// Abstract evaluation of a composite (spec §5). Each child is replaced by a
// relation table (the rule of spec §4, "Which relation stands in for a
// child"), and the tool generates one program that picks a row per child,
// joins the children on equal state at glued ports, lets composite ports
// inherit state through `expose`, and applies the composite's `combine` rules.
//
// The composite's own `facts` block is an implicit concrete child named
// `self`. Its ports are the child ports (`at(I,P)`) and composite ports it
// mentions. Interpretation (milestone 5, confirmed): `self` also receives
// the element-kind facts (the unary `elem` predicates of the instance
// signature, such as `node/1`) that the children hold for the elements it
// mentions, so that a mentioned element exists in `self` as it does in the
// flattened structure. Stubs contribute no kind facts.
import {
  defaultObserveRules,
  declareInstance,
  fragmentSubs,
  INTERFACE_SHOW,
  ProgramBuilder,
  sortFacts,
  type AssembledProgram,
  type Assuming,
} from './assemble';
import {
  at,
  atParts,
  checkAtRef,
  elemsOf,
  factLine,
  ownFacts,
  TermClasses,
  type FlatHost,
} from './flatten';
import type { Gadget, Problem } from './model';
import { groundParts, memo, problemOfGadget, type ComposeContext, type GroundParts } from './parts';
import type { Relation } from './relation';
import { fun, showTerm, type Term } from './term';

/** The instance name of a composite's own facts. */
export const SELF = 'self';

/** The unary `elem` predicates of a problem: its element kinds. */
export function kindPredicates(problem: Problem): Set<string> {
  return new Set(
    problem.instanceSig
      .filter((d) => d.args.length === 1 && d.args[0] === 'elem')
      .map((d) => d.name),
  );
}

/**
 * The element kinds that a gadget's facts give one of its ports: for a
 * concrete gadget, its unary kind facts on that port; for a composite, those
 * of every child port in the port's class, and its own facts on the port;
 * for a stub, none.
 */
export function portKinds(
  g: Gadget,
  params: Record<string, number>,
  port: string,
  ctx: ComposeContext,
  stack: string[] = [],
): Promise<Set<string>> {
  if (stack.includes(g.name) || g.variant === 'stub') return Promise.resolve(new Set());
  return memo(ctx, `kinds:${g.name}:${JSON.stringify(params)}:${port}`, async () => {
    const problem = problemOfGadget(ctx.project, g);
    const kinds = kindPredicates(problem);
    const out = new Set<string>();
    for (const f of await ownFacts(g, params, ctx))
      if (kinds.has(f.name) && f.args.length === 1 && showTerm(f.args[0]!) === port)
        out.add(f.name);
    if (g.variant === 'composite') {
      const parts = await groundParts(g, params, ctx);
      const classes = wiring(parts);
      const target = classes.find(g.ports.find((p) => p.key === port)?.term ?? fun(port));
      for (const place of parts.places) {
        for (const p of place.gadget.ports) {
          if (classes.find(at(place.inst, p.term)) !== target) continue;
          for (const k of await portKinds(place.gadget, place.params, p.key, ctx, [
            ...stack,
            g.name,
          ]))
            out.add(k);
        }
      }
    }
    return out;
  });
}

/** Union-find over child ports `at(I,P)` and composite ports, from glue and expose. */
function wiring(parts: GroundParts): TermClasses {
  const classes = new TermClasses();
  for (const place of parts.places)
    for (const p of place.gadget.ports) classes.add(at(place.inst, p.term));
  for (const [x, y] of parts.glue) classes.union(at(x.inst, x.port), at(y.inst, y.port));
  for (const e of parts.expose) classes.union(at(e.from.inst, e.from.port), e.to);
  return classes;
}

export interface SelfChild {
  /** The elements `self` shares with the rest: `at(I,P)` terms and composite port names. */
  ports: Term[];
  program: AssembledProgram;
  /** The kind facts added for the mentioned elements. */
  kindFacts: string[];
}

/**
 * The implicit `self` child of a composite, or undefined when the composite
 * has no own facts.
 */
export async function selfChild(
  g: Gadget,
  params: Record<string, number>,
  parts: GroundParts,
  ctx: ComposeContext,
): Promise<SelfChild | undefined> {
  const facts = await ownFacts(g, params, ctx);
  const problem = problemOfGadget(ctx.project, g);
  return selfChildOf(
    { name: g.name, problem, ports: g.ports, own: '`facts`' },
    facts,
    params,
    parts,
    ctx,
  );
}

/** The `self` child of a composite or of a reduction (whose own facts are its `out` facts). */
export async function selfChildOf(
  g: FlatHost,
  facts: Extract<Term, { t: 'fun' }>[],
  params: Record<string, number>,
  parts: GroundParts,
  ctx: ComposeContext,
): Promise<SelfChild | undefined> {
  if (facts.length === 0) return undefined;
  const { problem } = g;
  const placed = new Map(parts.places.map((p) => [p.key, p]));
  const portKeys = new Set(g.ports.map((p) => p.key));
  const ports = new Map<string, Term>();
  for (const f of facts) {
    for (const e of elemsOf(problem, f)) {
      const a = atParts(e);
      if (a) checkAtRef(g, placed, a);
      if (a || portKeys.has(showTerm(e))) ports.set(showTerm(e), e);
    }
  }
  const have = new Set(facts.map(showTerm));
  const classes = wiring(parts);
  const kindFacts: string[] = [];
  for (const [key, e] of ports) {
    const target = classes.find(e);
    const kinds = new Set<string>();
    for (const place of parts.places) {
      for (const p of place.gadget.ports) {
        if (classes.find(at(place.inst, p.term)) !== target) continue;
        for (const k of await portKinds(place.gadget, place.params, p.key, ctx)) kinds.add(k);
      }
    }
    for (const k of [...kinds].sort()) {
      const fact = `${k}(${key})`;
      if (!have.has(fact)) kindFacts.push(fact);
    }
  }
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  declareInstance(b, problem);
  for (const sub of fragmentSubs(problem)) b.sub(problem, sub);
  b.generated(
    `own facts of ${g.name} (the \`self\` child)`,
    facts.map(factLine).join('\n'),
    g.name,
  );
  if (kindFacts.length)
    b.generated(
      `kind facts of the elements \`self\` shares with the children of ${g.name}`,
      kindFacts.map((f) => `${f}.`).join(' '),
      g.name,
    );
  b.generated(
    `port facts of \`self\` in ${g.name}`,
    [...ports.keys()].map((p) => `port(${p}).`).join(' ') || '#defined port/1.',
    g.name,
  );
  const observe = problem.subs.filter((s) => s.name === 'observe');
  if (observe.length) for (const s of observe) b.sub(problem, s);
  else
    b.generated(
      `default observe rules of ${problem.name}`,
      defaultObserveRules(problem),
      problem.name,
    );
  b.generated('interface projection', INTERFACE_SHOW);
  return { ports: [...ports.values()], program: b.build(params), kindFacts };
}

/** A child in the abstract program: its instance name and the relation standing in for it. */
export interface AbstractChild {
  inst: Term;
  /** The table's identifier: the gadget name, or `(name,k)` for further parameter tuples. */
  table: string;
  relation: Relation;
}

/**
 * Assembles the abstract program of spec §5. `children` lists every child
 * (`self` included, with its ports as `at(I,P)` terms and port names).
 * Glue chains and two child ports exposed under one name are closed
 * transitively before the program is generated.
 */
export function assembleAbstract(
  ctx: ComposeContext,
  g: Gadget,
  parts: GroundParts,
  children: AbstractChild[],
  self: { ports: Term[] } | undefined,
  params: Record<string, number>,
  assuming?: Assuming,
): AssembledProgram {
  const problem = problemOfGadget(ctx.project, g);
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  b.generated(
    `port facts of ${g.name}`,
    '#defined port/1. ' + g.ports.map((p) => `port(${p.key}).`).join(' '),
    g.name,
  );
  abstractComposition(b, g, parts, children, self);
  const combine = g.subs.find((s) => s.name === 'combine');
  if (combine) b.sub(g, combine);
  const assume = assuming?.subs.find((s) => s.name === 'assuming');
  if (assuming && assume) b.sub(assuming, assume);
  b.generated('interface projection', INTERFACE_SHOW);
  return b.build(params);
}

/**
 * The generated part of the abstract program, shared by composites and
 * reductions: the children, their relation tables, glue and exposures, and
 * the rules that pick one row per child and join them.
 */
export function abstractComposition(
  b: ProgramBuilder,
  g: { name: string; ports: { key: string }[] },
  parts: GroundParts,
  children: AbstractChild[],
  self: { ports: Term[] } | undefined,
): void {
  const classes = wiring(parts);
  const selfInst = fun(SELF);
  for (const p of self?.ports ?? []) {
    const node = at(selfInst, p);
    const a = atParts(p);
    classes.union(node, a ? at(a.inst, a.port) : p);
  }
  const portKeys = new Set(g.ports.map((p) => p.key));
  const glue: string[] = [];
  const expose: string[] = [];
  for (const members of classes.classes()) {
    const childPorts = members.filter(
      (m) => atParts(m) !== undefined && !portKeys.has(showTerm(m)),
    );
    const names = members.filter((m) => portKeys.has(showTerm(m)));
    const pair = (m: Term) => {
      const a = atParts(m)!;
      return `${showTerm(a.inst)},${showTerm(a.port)}`;
    };
    for (let k = 1; k < childPorts.length; k++)
      glue.push(`gl_glue(${pair(childPorts[k - 1]!)},${pair(childPorts[k]!)}).`);
    for (const q of names)
      for (const m of childPorts) expose.push(`gl_expose(${pair(m)},${showTerm(q)}).`);
  }
  const tables = new Map<string, Relation>();
  for (const c of children) tables.set(c.table, c.relation);
  b.generated(
    `children of ${g.name}`,
    children.map((c) => `gl_inst(${showTerm(c.inst)},${c.table}).`).join(' ') ||
      '#defined gl_inst/2.',
    g.name,
  );
  for (const [id, rel] of tables) {
    b.generated(
      `relation table ${id}`,
      rel.rows
        .map((row, r) =>
          [`gl_row(${id},${r + 1}).`, ...row.map((a) => `gl_cell(${id},${r + 1},${a}).`)].join(' '),
        )
        .join('\n') || `% ${id} has no rows`,
      g.name,
    );
  }
  b.generated(`glue of ${g.name}, closed transitively`, glue.join('\n') || '%', g.name);
  b.generated(`exposures of ${g.name}`, expose.join('\n') || '%', g.name);
  b.generated(
    'abstract composition',
    [
      '#defined gl_row/2. #defined gl_cell/3. #defined gl_glue/4. #defined gl_expose/3.',
      '1 { gl_pick(I,R) : gl_row(G,R) } 1 :- gl_inst(I,G).',
      'child(I,A) :- gl_pick(I,R), gl_inst(I,G), gl_cell(G,R,A).',
      '% glued ports carry the same set of states',
      ':- gl_glue(I1,P1,I2,P2), child(I1,state(P1,V)), not child(I2,state(P2,V)).',
      ':- gl_glue(I1,P1,I2,P2), child(I2,state(P2,V)), not child(I1,state(P1,V)).',
      '% composite ports inherit state',
      'state(Q,V) :- gl_expose(I,P,Q), child(I,state(P,V)).',
    ].join('\n'),
    g.name,
  );
}

/** Table identifiers: a gadget's name for its first parameter tuple, `(name,k)` for later ones. */
export class TableIds {
  private readonly ids = new Map<string, string>();
  private readonly count = new Map<string, number>();

  id(gadget: string, params: Record<string, number>): string {
    const key = `${gadget}:${JSON.stringify(params)}`;
    let id = this.ids.get(key);
    if (!id) {
      const n = (this.count.get(gadget) ?? 0) + 1;
      this.count.set(gadget, n);
      id = n === 1 ? gadget : `(${gadget},${n})`;
      this.ids.set(key, id);
    }
    return id;
  }
}
