// The scene of a concrete object: what a renderer draws (spec §8). Renderers
// are plug-ins behind one interface, "facts and witness in, edit operations
// out": a `Scene` and an `Overlay` go in, and the operations of edits.ts come
// out. The scene holds no pixels beyond the positions of the `layout` block.
import type { FactBlock, GroundFact } from './ground';
import { statementsOf } from './lint';
import type { PredDecl, Problem } from './model';
import { parseTerm, showTerm, TermError, type Term } from './term';
import { labelText, type Shape, type ViewRule, type ViewSpec } from './view';

export interface Point {
  x: number;
  y: number;
}

export interface SceneKind {
  pred: string;
  /** The fact that declares the element, such as `node(a)`. */
  fact: string;
  shape: Shape;
  label: string;
  locked: boolean;
}

export interface SceneAttr {
  pred: string;
  fact: string;
  text: string;
  locked: boolean;
}

export interface SceneElement {
  /** The element's name as clingo prints it. */
  id: string;
  term: Term;
  /** The vertex facts of the element; empty if it only occurs in other facts. */
  kinds: SceneKind[];
  shape: Shape;
  attrs: SceneAttr[];
  port: boolean;
  /** From the `layout` block; absent until the element is placed. */
  pos?: Point;
}

export interface SceneLink {
  fact: string;
  pred: string;
  from: string;
  to: string;
  directed: boolean;
  label: string;
  locked: boolean;
}

export interface SceneHyper {
  fact: string;
  pred: string;
  /** Members in argument order. */
  members: string[];
  label: string;
  locked: boolean;
}

export interface Scene {
  elements: SceneElement[];
  links: SceneLink[];
  hypers: SceneHyper[];
  /** Facts without elements, and facts no drawing rule covers: fact table only. */
  others: { fact: string; pred: string; locked: boolean }[];
  /** Paint from instance facts whose view line is `paint`. */
  paint: Overlay;
}

/** What a witness (or painted instance facts) adds to the drawing. */
export interface Overlay {
  /** By element id. */
  vertices: Record<string, { fill?: string; ring?: boolean; bold?: boolean; labels: string[] }>;
  links: { from: string; to: string; colour?: string; label: string; pred: string }[];
  /** Atoms that no rule draws. */
  rest: string[];
}

const sig = (name: string, arity: number) => `${name}/${arity}`;

/** Positions from a `layout` sub-block: its ground `pos(E, X, Y)` facts. */
export function layoutOf(block: FactBlock): Map<string, Point> {
  const out = new Map<string, Point>();
  const sub = block.subs.find((s) => s.name === 'layout');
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

function declOf(problem: Problem, pred: string, arity: number): PredDecl | undefined {
  return (
    problem.instanceSig.find((d) => d.name === pred && d.args.length === arity) ??
    problem.witnessSig.find((d) => d.name === pred && d.args.length === arity)
  );
}

function emptyOverlay(): Overlay {
  return { vertices: {}, links: [], rest: [] };
}

function paintAtom(o: Overlay, rule: ViewRule, args: string[], key: string) {
  const vertex = (id: string) => (o.vertices[id] ??= { labels: [] });
  switch (rule.kind) {
    case 'paint': {
      const colour =
        rule.style === 'fill' &&
        rule.value !== undefined &&
        Object.hasOwn(rule.palette, args[rule.value]!)
          ? rule.palette[args[rule.value]!]
          : undefined;
      if (rule.elems.length === 1) {
        const v = vertex(args[rule.elems[0]!]!);
        if (rule.style === 'ring') v.ring = true;
        else if (rule.style === 'bold') v.bold = true;
        else if (colour) v.fill = colour;
        else v.labels.push(args[rule.value!]!);
      } else {
        o.links.push({
          from: args[rule.elems[0]!]!,
          to: args[rule.elems[1]!]!,
          ...(colour ? { colour } : {}),
          label: rule.style === 'fill' && !colour ? args[rule.value!]! : '',
          pred: rule.pred,
        });
      }
      break;
    }
    case 'vertex':
      vertex(args[rule.elem]!).ring = true;
      break;
    case 'attr':
      vertex(args[rule.elem]!).labels.push(labelText(rule.label, args));
      break;
    case 'link':
      o.links.push({
        from: args[rule.from]!,
        to: args[rule.to]!,
        label: labelText(rule.label, args),
        pred: rule.pred,
      });
      break;
    default:
      o.rest.push(key);
  }
}

/** The overlay of a set of ground atoms, such as a witness. Unknown atoms go to `rest`. */
export function buildOverlay(view: ViewSpec, atoms: string[]): Overlay {
  const o = emptyOverlay();
  for (const text of atoms) {
    let t: Term;
    try {
      t = parseTerm(text);
    } catch (e) {
      if (!(e instanceof TermError)) throw e;
      continue;
    }
    if (t.t !== 'fun') continue;
    const rule = view.rules.get(sig(t.name, t.args.length));
    if (!rule || !rule.witness) {
      if (t.name !== 'state' && t.name !== 'summary') o.rest.push(text);
      continue;
    }
    paintAtom(o, rule, t.args.map(showTerm), showTerm(t));
  }
  return o;
}

/** Builds the scene of a block from its ground facts, its ports and its layout. */
export function buildScene(
  problem: Problem,
  view: ViewSpec,
  facts: GroundFact[],
  ports: string[],
  layout: Map<string, Point>,
): Scene {
  const elements = new Map<string, SceneElement>();
  const element = (id: string, term: Term): SceneElement => {
    let e = elements.get(id);
    if (!e) {
      e = { id, term, kinds: [], shape: 'circle', attrs: [], port: false };
      const pos = layout.get(id);
      if (pos) e.pos = pos;
      elements.set(id, e);
    }
    return e;
  };
  const scene: Scene = { elements: [], links: [], hypers: [], others: [], paint: emptyOverlay() };
  for (const f of facts) {
    const decl = declOf(problem, f.pred, f.args.length);
    const rule = view.rules.get(sig(f.pred, f.args.length));
    // every term at an `elem` position is an element, whatever draws the fact
    decl?.args.forEach((sort, k) => {
      if (sort === 'elem') element(f.args[k]!, f.atom.args[k]!);
    });
    if (!decl || !rule) {
      scene.others.push({ fact: f.key, pred: f.pred, locked: f.derived });
      continue;
    }
    switch (rule.kind) {
      case 'vertex': {
        const e = element(f.args[rule.elem]!, f.atom.args[rule.elem]!);
        if (e.kinds.length === 0) e.shape = rule.shape;
        e.kinds.push({
          pred: f.pred,
          fact: f.key,
          shape: rule.shape,
          label: labelText(rule.label, f.args),
          locked: f.derived,
        });
        break;
      }
      case 'attr':
        element(f.args[rule.elem]!, f.atom.args[rule.elem]!).attrs.push({
          pred: f.pred,
          fact: f.key,
          text: labelText(rule.label, f.args),
          locked: f.derived,
        });
        break;
      case 'link':
        scene.links.push({
          fact: f.key,
          pred: f.pred,
          from: f.args[rule.from]!,
          to: f.args[rule.to]!,
          directed: rule.directed,
          label: labelText(rule.label, f.args),
          locked: f.derived,
        });
        break;
      case 'hyper':
        scene.hypers.push({
          fact: f.key,
          pred: f.pred,
          members: rule.elems.map((k) => f.args[k]!),
          label: labelText(rule.label, f.args),
          locked: f.derived,
        });
        break;
      case 'paint':
        paintAtom(scene.paint, rule, f.args, f.key);
        scene.others.push({ fact: f.key, pred: f.pred, locked: f.derived });
        break;
      case 'global':
        scene.others.push({ fact: f.key, pred: f.pred, locked: f.derived });
    }
  }
  for (const p of ports) {
    let term: Term;
    try {
      term = parseTerm(p);
    } catch (e) {
      if (!(e instanceof TermError)) throw e;
      continue;
    }
    element(p, term).port = true;
  }
  scene.elements = [...elements.values()];
  return scene;
}

/** The facts of a scene that mention an element. */
export function factsOfElement(problem: Problem, facts: GroundFact[], id: string): GroundFact[] {
  return facts.filter((f) => {
    const decl = declOf(problem, f.pred, f.args.length);
    return decl?.args.some((sort, k) => sort === 'elem' && f.args[k] === id) ?? false;
  });
}

/** File ranges of the fact statements that produce the given facts (for highlighting in the text). */
export function factSpans(
  block: FactBlock,
  facts: GroundFact[],
  keys: ReadonlySet<string>,
): { from: number; to: number }[] {
  const sub = block.subs.find((s) => s.name === 'facts');
  if (!sub) return [];
  const stmts = statementsOf(sub);
  const picked = new Set<number>();
  for (const f of facts) if (keys.has(f.key)) for (const k of f.statements) picked.add(k);
  return [...picked]
    .sort((a, b) => a - b)
    .flatMap((k) => {
      const st = stmts[k];
      return st ? [{ from: sub.bodyStart + st.start, to: sub.bodyStart + st.end }] : [];
    });
}

/** The ground facts written by the fact statement at a file offset; empty when there is none. */
export function factsAt(block: FactBlock, facts: GroundFact[], offset: number): GroundFact[] {
  const sub = block.subs.find((s) => s.name === 'facts');
  if (!sub) return [];
  const at = offset - sub.bodyStart;
  const k = statementsOf(sub).findIndex((st) => st.start <= at && at <= st.end);
  return k < 0 ? [] : facts.filter((f) => f.statements.includes(k));
}
