// Concrete evaluation of a composite: flattening (spec §5).
//
// 1. Instantiate each child recursively. Element e of instance I becomes
//    at(I, e); nesting gives at(I, at(J, e)). Only `elem` arguments are renamed.
// 2. Ground each child's facts with its parameter values (memoised).
// 3. Build equivalence classes of elements from glue and expose (union-find).
// 4. Pick a representative per class: the composite port name if there is
//    one, otherwise the least member in clingo's term order.
// 5. Rewrite all facts to representatives, add the composite's own facts,
//    and remove duplicates.
// 6. Keep a provenance map from each element to its instance path and local name.
//
// A stub child flattens to its implementation, through the `with` renaming.
// An unimplemented stub has no concrete semantics: flattening then fails
// with the list of stubs that need an implementation.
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
import { groundFacts } from './ground';
import { getBlock, type Gadget, type Problem } from './model';
import {
  ComposeError,
  groundParts,
  implementationOf,
  memo,
  problemOfGadget,
  type ComposeContext,
  type GroundParts,
} from './parts';
import { compareTerms, fun, parseTerm, showTerm, type Term } from './term';

export interface Provenance {
  /** Instance names from the outermost composite inwards; empty for the composite's own elements. */
  path: string[];
  /** The element's name inside the innermost gadget. */
  local: string;
}

export interface Flattened {
  /** The flattened facts, without duplicates. */
  facts: Extract<Term, { t: 'fun' }>[];
  /** By element (printed): where it comes from. */
  provenance: Map<string, Provenance>;
  /** The gadget's ports. */
  ports: string[];
  /**
   * Every name of every element, printed, to the element it denotes here.
   * Glued elements have several names; nested instances give nested `at`
   * names. Witness maps may use any of them (spec §6).
   */
  aliases: Map<string, string>;
}

/** What `flattenPlaced` needs to know of a composite or a reduction. */
export interface FlatHost {
  name: string;
  problem: Problem;
  ports: { key: string; term: Term }[];
  /** Where the own facts are written, for messages. */
  own: string;
}

/** Applies `f` to every `elem` argument of an atom, by the problem's instance signature. */
export function mapElems(
  problem: Problem,
  atom: Extract<Term, { t: 'fun' }>,
  f: (e: Term) => Term,
): Extract<Term, { t: 'fun' }> {
  const decl = problem.instanceSig.find(
    (d) => d.name === atom.name && d.args.length === atom.args.length,
  );
  if (!decl) return atom;
  return { ...atom, args: atom.args.map((a, k) => (decl.args[k] === 'elem' ? f(a) : a)) };
}

/** The `elem` arguments of an atom. */
export function elemsOf(problem: Problem, atom: Extract<Term, { t: 'fun' }>): Term[] {
  const out: Term[] = [];
  mapElems(problem, atom, (e) => (out.push(e), e));
  return out;
}

export const at = (inst: Term, e: Term): Term => fun('at', [inst, e]);

/** If `t` is `at(I, P)`, its parts. */
export function atParts(t: Term): { inst: Term; port: Term } | undefined {
  return t.t === 'fun' && t.name === 'at' && t.args.length === 2 && !t.neg
    ? { inst: t.args[0]!, port: t.args[1]! }
    : undefined;
}

/** Union-find over ground terms, by printed form. */
export class TermClasses {
  private readonly parent = new Map<string, string>();
  readonly terms = new Map<string, Term>();

  add(t: Term): string {
    const k = showTerm(t);
    if (!this.parent.has(k)) {
      this.parent.set(k, k);
      this.terms.set(k, t);
    }
    return k;
  }

  find(t: Term | string): string {
    let k = typeof t === 'string' ? t : this.add(t);
    while (this.parent.get(k) !== k) {
      const p = this.parent.get(k)!;
      this.parent.set(k, this.parent.get(p)!);
      k = p;
    }
    return k;
  }

  union(a: Term, b: Term): void {
    const x = this.find(a);
    const y = this.find(b);
    if (x !== y) this.parent.set(x, y);
  }

  /** The classes, each with its members in term order. */
  classes(): Term[][] {
    const by = new Map<string, Term[]>();
    for (const [k, t] of this.terms) {
      const r = this.find(k);
      if (!by.has(r)) by.set(r, []);
      by.get(r)!.push(t);
    }
    return [...by.values()].map((c) => c.sort(compareTerms));
  }
}

/**
 * Flattens a gadget to one fact set. Concrete gadgets give their ground
 * facts; composites are flattened recursively; implemented stubs give their
 * implementation's facts with its ports renamed to the stub's.
 */
export function flatten(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
  stack: string[] = [],
): Promise<Flattened> {
  return memo(ctx, `flat:${g.name}:${JSON.stringify(params)}`, () =>
    flattenNow(g, params, ctx, stack),
  );
}

async function flattenNow(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
  stack: string[],
): Promise<Flattened> {
  if (stack.includes(g.name))
    throw new ComposeError(
      `composite \`${g.name}\` contains itself: ${[...stack, g.name].join(' → ')}`,
    );
  const problem = problemOfGadget(ctx.project, g);
  const ports = g.ports.map((p) => p.key);
  if (g.variant === 'concrete') {
    const facts = await ownFacts(g, params, ctx);
    const provenance = new Map<string, Provenance>();
    for (const f of facts)
      for (const e of elemsOf(problem, f))
        provenance.set(showTerm(e), { path: [], local: showTerm(e) });
    for (const p of ports) provenance.set(p, { path: [], local: p });
    return {
      facts,
      provenance,
      ports,
      aliases: new Map([...provenance.keys()].map((k) => [k, k])),
    };
  }
  if (g.variant === 'stub') {
    const missing = await unimplementedStubs(g, params, ctx);
    if (missing.length)
      throw new ComposeError(
        `the concrete side needs implementations of ${missing.map((s) => `\`${s}\``).join(', ')}`,
        'error',
        [],
        missing,
      );
    const impl = implementationOf(ctx.project, g.name)!;
    const target = getBlock(ctx.project, impl.gadget.name, 'gadget')!;
    const inner = await flatten(target, {}, ctx, [...stack, g.name]);
    // the implementation's port r(p) is the stub's port p
    const rename = new Map<string, Term>();
    for (const p of g.ports) {
      const r = impl.renaming.find((x) => x.from === p.key)?.to ?? p.key;
      rename.set(r, p.term);
    }
    const sub = (e: Term) => rename.get(showTerm(e)) ?? e;
    const provenance = new Map<string, Provenance>();
    for (const [k, v] of inner.provenance) provenance.set(showTerm(sub(parseTerm(k))), v);
    const aliases = new Map<string, string>();
    for (const [n, r] of inner.aliases) {
      const to = showTerm(sub(parseTerm(r)));
      aliases.set(n, to);
      aliases.set(showTerm(sub(parseTerm(n))), to);
    }
    // a stub port's own name wins over an inner element of the same name
    for (const p of g.ports) aliases.set(p.key, p.key);
    return {
      facts: inner.facts.map((f) => mapElems(problem, f, sub)),
      provenance,
      ports,
      aliases,
    };
  }
  return flattenComposite(g, params, problem, ctx, stack);
}

/** The ground facts of a gadget's own `facts` block (memoised). */
export async function ownFacts(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
): Promise<Extract<Term, { t: 'fun' }>[]> {
  if (!g.subs.some((s) => s.name === 'facts')) return [];
  return memo(ctx, `facts:${g.name}:${JSON.stringify(params)}`, async () => {
    const r = await groundFacts(ctx.project, g, ctx.engine, {
      params,
      timeoutMs: ctx.limits.explicitTimeoutMs,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    if (r.status !== 'ok')
      throw new ComposeError(
        `\`facts\` of \`${g.name}\`: ${r.message ?? r.status}`,
        r.status === 'unknown' ? 'unknown' : 'error',
        r.diagnostics,
      );
    return r.facts.map((f) => f.atom);
  });
}

/** The stubs without an `implement` statement that a gadget's concrete side would need. */
export async function unimplementedStubs(
  g: Gadget,
  params: Record<string, number>,
  ctx: ComposeContext,
  stack: string[] = [],
): Promise<string[]> {
  if (stack.includes(g.name)) return [];
  if (g.variant === 'concrete') return [];
  if (g.variant === 'stub') {
    const impl = implementationOf(ctx.project, g.name);
    const target = impl && getBlock(ctx.project, impl.gadget.name, 'gadget');
    if (!target) return [g.name];
    return unimplementedStubs(target, {}, ctx, [...stack, g.name]);
  }
  const parts = await groundParts(g, params, ctx);
  const out = new Set<string>();
  for (const p of parts.places)
    for (const s of await unimplementedStubs(p.gadget, p.params, ctx, [...stack, g.name]))
      out.add(s);
  return [...out].sort();
}

async function flattenComposite(
  g: Gadget,
  params: Record<string, number>,
  problem: Problem,
  ctx: ComposeContext,
  stack: string[],
): Promise<Flattened> {
  const missing = await unimplementedStubs(g, params, ctx, stack);
  if (missing.length)
    throw new ComposeError(
      `the concrete side needs implementations of ${missing.map((s) => `\`${s}\``).join(', ')}`,
      'error',
      [],
      missing,
    );
  const parts = await groundParts(g, params, ctx);
  const own = await ownFacts(g, params, ctx);
  return flattenPlaced({ name: g.name, problem, ports: g.ports, own: '`facts`' }, parts, own, ctx, [
    ...stack,
    g.name,
  ]);
}

/**
 * Steps 1 to 6 of flattening for anything that places gadgets: a composite
 * (with its ports and own facts) or a reduction (no ports; its `out` facts).
 */
export async function flattenPlaced(
  host: FlatHost,
  parts: GroundParts,
  own: Extract<Term, { t: 'fun' }>[],
  ctx: ComposeContext,
  stack: string[],
): Promise<Flattened> {
  const { problem } = host;
  const classes = new TermClasses();
  const portKeys = new Set(host.ports.map((p) => p.key));
  for (const p of host.ports) classes.add(p.term);
  const raw: Extract<Term, { t: 'fun' }>[] = [];
  const provenance = new Map<string, Provenance>();
  // every name of a child's element, to the child's element as named here
  const names: [string, Term][] = [];
  for (const place of parts.places) {
    const child = await flatten(place.gadget, place.params, ctx, stack);
    const rename = (e: Term) => at(place.inst, e);
    for (const f of child.facts) raw.push(mapElems(problem, f, rename));
    for (const [e, prov] of child.provenance) {
      const t = classes.add(rename(parseTerm(e)));
      provenance.set(t, { path: [place.key, ...prov.path], local: prov.local });
    }
    for (const [n, r] of child.aliases)
      names.push([showTerm(rename(parseTerm(n))), rename(parseTerm(r))]);
  }
  for (const [x, y] of parts.glue) classes.union(at(x.inst, x.port), at(y.inst, y.port));
  for (const e of parts.expose) classes.union(at(e.from.inst, e.from.port), e.to);
  const placed = new Map(parts.places.map((p) => [p.key, p]));
  for (const f of own) {
    for (const e of elemsOf(problem, f)) {
      const a = atParts(e);
      if (a) checkAtRef(host, placed, a);
      const k = classes.add(e);
      if (!provenance.has(k)) provenance.set(k, { path: [], local: k });
    }
    raw.push(f);
  }
  // representatives: a host port if the class has one, else the least member
  const rep = new Map<string, Term>();
  for (const members of classes.classes()) {
    const r = members.find((m) => portKeys.has(showTerm(m))) ?? members[0]!;
    for (const m of members) rep.set(showTerm(m), r);
  }
  const toRep = (e: Term) => rep.get(showTerm(e)) ?? e;
  const facts: Extract<Term, { t: 'fun' }>[] = [];
  const seen = new Set<string>();
  for (const f of raw) {
    const x = mapElems(problem, f, toRep);
    const k = showTerm(x);
    if (seen.has(k)) continue;
    seen.add(k);
    facts.push(x);
  }
  const prov = new Map<string, Provenance>();
  for (const [k, r] of rep) {
    const rk = showTerm(r);
    if (prov.has(rk)) continue;
    prov.set(
      rk,
      portKeys.has(rk) ? { path: [], local: rk } : (provenance.get(rk) ?? { path: [], local: k }),
    );
  }
  for (const p of portKeys) if (!prov.has(p)) prov.set(p, { path: [], local: p });
  const aliases = new Map<string, string>();
  for (const [n, e] of names) aliases.set(n, showTerm(toRep(e)));
  for (const [k, r] of rep) aliases.set(k, showTerm(r));
  for (const p of portKeys) aliases.set(p, p);
  return { facts, provenance: prov, ports: [...portKeys], aliases };
}

/** `at(I, P)` in a composite's facts must name a port P of a placed instance I. */
export function checkAtRef(
  g: { name: string; own: string },
  placed: Map<string, { gadget: Gadget }>,
  a: { inst: Term; port: Term },
): void {
  const p = placed.get(showTerm(a.inst));
  const shown = `at(${showTerm(a.inst)},${showTerm(a.port)})`;
  if (!p)
    throw new ComposeError(
      `\`${shown}\` in ${g.own} of \`${g.name}\`: no instance \`${showTerm(a.inst)}\` is placed`,
    );
  if (!p.gadget.ports.some((x) => x.key === showTerm(a.port)))
    throw new ComposeError(
      `\`${shown}\` in ${g.own} of \`${g.name}\`: gadget \`${p.gadget.name}\` has no port \`${showTerm(a.port)}\``,
    );
}

/** A fact as a clingo statement. */
export const factLine = (f: Term) => `${showTerm(f)}.`;

/**
 * Assembles the relation program of a flattened composite: sort facts,
 * fragment encoding, the flattened facts, port facts, observe rules of the
 * problem and the composite (or the defaults), `assuming`, and the projection.
 */
export function assembleFlattened(
  ctx: ComposeContext,
  g: Gadget,
  flat: Flattened,
  params: Record<string, number>,
  assuming?: Assuming,
): AssembledProgram {
  const problem = problemOfGadget(ctx.project, g);
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
  declareInstance(b, problem);
  for (const sub of fragmentSubs(problem)) b.sub(problem, sub);
  b.generated(`flattened facts of ${g.name}`, flat.facts.map(factLine).join('\n') || '%', g.name);
  b.generated(`port facts of ${g.name}`, g.ports.map((p) => `port(${p.key}).`).join(' '), g.name);
  const observe = [problem, g].flatMap((x) =>
    x.subs.filter((s) => s.name === 'observe').map((s) => [x, s] as const),
  );
  if (observe.length) for (const [x, s] of observe) b.sub(x, s);
  else
    b.generated(
      `default observe rules of ${problem.name}`,
      defaultObserveRules(problem),
      problem.name,
    );
  const assume = assuming?.subs.find((s) => s.name === 'assuming');
  if (assuming && assume) b.sub(assuming, assume);
  b.generated('interface projection', INTERFACE_SHOW);
  return b.build(params);
}
