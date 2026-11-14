// What the composite canvas draws (spec §8, "Canvas for composites"), built
// from the ground `parts` block:
//
// - the box view: one box per placed instance, with its ports as pins; glue
//   between pins; exposures from pins to the composite's ports on the frame;
//   a box for the composite's own facts (the `self` child) with the elements
//   it shares; stubs marked, with their implementing gadget if any. Atoms
//   produced by rules are locked: the canvas edits only ground facts.
// - the flattened view: the flattened facts as ground facts of the
//   composite, read-only, with each element's instance path.
import type { AspEngine } from '@gadgetlab/engine/api';
import { atParts, elemsOf, flatten, ownFacts, type Provenance } from './flatten';
import type { GroundFact } from './ground';
import { DEFAULT_LIMITS, type Limits } from './limits';
import { statementsOf } from './lint';
import { getBlock, type Gadget, type Project, type ProjectDiagnostic } from './model';
import {
  ComposeError,
  composeContext,
  groundParts,
  implementationOf,
  problemOfGadget,
  type GroundParts,
} from './parts';
import type { Point } from './scene';
import { showTerm, type Term } from './term';

export interface CompositeBox {
  /** The instance name, printed. */
  inst: string;
  gadget: string;
  variant: Gadget['variant'];
  /** For a stub: the gadget of its `implement` statement. */
  implementedBy?: string;
  ports: string[];
  /** Parameter values that differ from the gadget's defaults. */
  params: Record<string, number>;
  /** The gadget's parameters with their default values, in declaration order. */
  defaults: Record<string, number>;
  /** Parameters whose value comes from a rule, not a ground `param` fact: not editable on the canvas. */
  lockedParams: string[];
  /** Placed by a rule, not a ground fact: not editable on the canvas. */
  locked: boolean;
}

export interface CompositeWire {
  a: { inst: string; port: string };
  b: { inst: string; port: string };
  locked: boolean;
}

export interface CompositeExposure {
  from: { inst: string; port: string };
  to: string;
  locked: boolean;
}

export interface CompositeView {
  boxes: CompositeBox[];
  glue: CompositeWire[];
  expose: CompositeExposure[];
  /** The composite's ports. */
  ports: string[];
  /** The composite's own facts, if any: the elements they share with the rest. */
  self?: { ports: string[]; facts: number };
  /** Positions from `layout`, by instance name. */
  positions: Map<string, Point>;
}

export type CompositeViewResult =
  | { status: 'ok'; view: CompositeView }
  | { status: 'error' | 'unknown'; message: string; diagnostics: ProjectDiagnostic[] };

interface ViewOptions {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
}

/** The atoms written as ground facts in `parts`, printed (with the composite's defaults). */
function factAtoms(g: Gadget): Set<string> {
  const out = new Set<string>();
  const sub = g.subs.find((s) => s.name === 'parts');
  if (!sub) return out;
  for (const st of statementsOf(sub))
    if (st.kind === 'fact') for (const a of st.atoms!) out.add(showTerm(a));
  return out;
}

/** Positions from a composite's `layout`. */
export function compositeLayout(g: Gadget): Map<string, Point> {
  const out = new Map<string, Point>();
  const sub = g.subs.find((s) => s.name === 'layout');
  if (!sub) return out;
  for (const st of statementsOf(sub)) {
    for (const a of st.atoms ?? []) {
      if (a.t !== 'fun' || a.name !== 'pos' || a.args.length !== 3) continue;
      const [e, x, y] = a.args as [Term, Term, Term];
      if (x.t === 'num' && y.t === 'num') out.set(showTerm(e), { x: x.v, y: y.v });
    }
  }
  return out;
}

function boxView(
  project: Project,
  g: Gadget,
  parts: GroundParts,
  self: CompositeView['self'],
): CompositeView {
  const written = factAtoms(g);
  const ref = (inst: Term, port: Term) => ({ inst: showTerm(inst), port: showTerm(port) });
  const tuple = (r: { inst: string; port: string }) => `(${r.inst},${r.port})`;
  const boxes = parts.places.map((p): CompositeBox => {
    const defaults = Object.fromEntries(p.gadget.params.map((x) => [x.name, x.value]));
    const params = Object.fromEntries(
      Object.entries(p.params).filter(([k, v]) => defaults[k] !== v),
    );
    const impl = p.gadget.variant === 'stub' ? implementationOf(project, p.gadget.name) : undefined;
    return {
      inst: p.key,
      gadget: p.gadget.name,
      variant: p.gadget.variant,
      ...(impl ? { implementedBy: impl.gadget.name } : {}),
      ports: p.gadget.ports.map((x) => x.key),
      params,
      defaults,
      lockedParams: Object.keys(params).filter(
        (k) => !written.has(`param(${p.key},${k},${params[k]})`),
      ),
      locked: !written.has(`place(${p.gadget.name},${p.key})`),
    };
  });
  const glue = parts.glue.map(([x, y]): CompositeWire => {
    const a = ref(x.inst, x.port);
    const b = ref(y.inst, y.port);
    return { a, b, locked: !written.has(`glue(${tuple(a)},${tuple(b)})`) };
  });
  const expose = parts.expose.map((e): CompositeExposure => {
    const from = ref(e.from.inst, e.from.port);
    const to = showTerm(e.to);
    return { from, to, locked: !written.has(`expose(${tuple(from)},${to})`) };
  });
  return {
    boxes,
    glue,
    expose,
    ports: g.ports.map((p) => p.key),
    ...(self ? { self } : {}),
    positions: compositeLayout(g),
  };
}

/** The box view of a composite: grounds `parts` (and `facts`, for the `self` box). */
export async function compositeView(
  project: Project,
  g: Gadget,
  engine: AspEngine,
  opts: ViewOptions = {},
): Promise<CompositeViewResult> {
  const ctx = composeContext(project, engine, {
    limits: { ...DEFAULT_LIMITS, ...opts.limits },
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  try {
    const parts = await groundParts(g, {}, ctx);
    const own = await ownFacts(g, {}, ctx);
    let self: CompositeView['self'];
    if (own.length) {
      const problem = problemOfGadget(project, g);
      const portKeys = new Set(g.ports.map((p) => p.key));
      const shared = new Set<string>();
      for (const f of own)
        for (const e of elemsOf(problem, f))
          if (atParts(e) || portKeys.has(showTerm(e))) shared.add(showTerm(e));
      self = { ports: [...shared], facts: own.length };
    }
    return { status: 'ok', view: boxView(project, g, parts, self) };
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return { status: e.status, message: e.message, diagnostics: e.diagnostics };
  }
}

export interface FlattenedFacts {
  status: 'ok' | 'error' | 'unknown';
  message?: string;
  /** The flattened facts, as ground facts of the composite (all read-only). */
  facts: GroundFact[];
  /** By element: its instance path and local name. */
  provenance: Map<string, Provenance>;
  diagnostics: ProjectDiagnostic[];
}

/** The flattened facts of a composite, for the read-only flattened view. */
export async function flattenedFacts(
  project: Project,
  g: Gadget,
  engine: AspEngine,
  opts: ViewOptions = {},
): Promise<FlattenedFacts> {
  const ctx = composeContext(project, engine, {
    limits: { ...DEFAULT_LIMITS, ...opts.limits },
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  try {
    if (!getBlock(project, g.problem.name, 'problem'))
      throw new ComposeError(`unknown problem \`${g.problem.name}\``);
    const flat = await flatten(g, {}, ctx);
    const facts = flat.facts.map((atom): GroundFact => ({
      key: showTerm(atom),
      atom,
      pred: atom.name,
      args: atom.args.map(showTerm),
      statements: [],
      derived: false,
    }));
    return { status: 'ok', facts, provenance: flat.provenance, diagnostics: [] };
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return {
      status: e.status,
      message: e.message,
      facts: [],
      provenance: new Map(),
      diagnostics: e.diagnostics,
    };
  }
}
