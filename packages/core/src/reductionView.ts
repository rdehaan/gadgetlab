// The data of the reduction viewer (spec §6, "Results"): a source instance
// and its expansion side by side, with the gadget instances of the target as
// groups that can be collapsed, and one witness on each side when both are
// yes-instances. The UI draws this; it holds no semantics of its own.
import type { AspEngine } from '@gadgetlab/engine/api';
import { mapElems, type Provenance } from './flatten';
import type { GroundFact } from './ground';
import { groundFacts } from './ground';
import { DEFAULT_LIMITS, type Limits } from './limits';
import {
  getBlock,
  isQuantified,
  type Problem,
  type Project,
  type ProjectDiagnostic,
  type Reduction,
} from './model';
import { ComposeError, composeContext } from './parts';
import { decideQuantified, factsPart } from './quantified';
import { expand, reductionProblems } from './reduction';
import { compareTerms, fun, parseTerm, showTerm, type Term } from './term';
import type { Answer } from './testrun';
import { assembleDecision, moveCaption } from './witness';

type Fact = Extract<Term, { t: 'fun' }>;

/** A gadget instance of the target: a group of elements in the viewer. */
export interface ViewGroup {
  /** The instance name, which carries the source elements it came from. */
  instance: string;
  gadget: string;
  /** The target elements that belong to it (each element belongs to one group). */
  elements: string[];
}

export interface ReductionView {
  status: 'ok' | 'error' | 'unknown';
  message?: string;
  source: {
    problem: Problem;
    facts: GroundFact[];
    answer?: Answer;
    witness?: string[];
    /** For a quantified problem: what `witness` is (the outermost block's deciding move). */
    witnessNote?: string;
  };
  target?: {
    problem: Problem;
    facts: GroundFact[];
    /** By element: its instance path and local name. */
    provenance: Map<string, Provenance>;
    groups: ViewGroup[];
    /** Every name of every element, to the element it denotes. */
    aliases: Map<string, string>;
    answer?: Answer;
    witness?: string[];
    witnessNote?: string;
  };
  diagnostics: ProjectDiagnostic[];
}

export const asGroundFact = (atom: Fact): GroundFact => ({
  key: showTerm(atom),
  atom,
  pred: atom.name,
  args: atom.args.map(showTerm),
  statements: [],
  derived: false,
});

const sortFacts = (facts: string[]): Fact[] => (facts.map(parseTerm) as Fact[]).sort(compareTerms);

/** The ground facts of a named `instance` block, as sorted atoms. */
export async function instanceFacts(
  project: Project,
  name: string,
  engine: AspEngine,
  signal?: AbortSignal,
): Promise<string[]> {
  const block = getBlock(project, name, 'instance');
  if (!block) throw new ComposeError(`unknown instance \`${name}\``);
  const r = await groundFacts(project, block, engine, signal ? { signal } : {});
  if (r.status !== 'ok')
    throw new ComposeError(
      `\`facts\` of \`${name}\`: ${r.message ?? r.status}`,
      r.status === 'unknown' ? 'unknown' : 'error',
      r.diagnostics,
    );
  return sortFacts(r.facts.map((f) => f.key)).map(showTerm);
}

export interface ReductionViewOptions {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  /** Decide both sides and fetch one witness each (default true). */
  solve?: boolean;
}

/**
 * Expands a reduction on a source instance and, unless told otherwise,
 * decides both sides, with one witness each.
 */
export async function reductionView(
  project: Project,
  red: Reduction,
  sourceFacts: string[],
  engine: AspEngine,
  opts: ReductionViewOptions = {},
): Promise<ReductionView> {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const ctx = composeContext(project, engine, {
    limits,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  let problems: { source: Problem; target: Problem };
  try {
    problems = reductionProblems(project, red);
  } catch (e) {
    return {
      status: 'error',
      message: (e as Error).message,
      source: { problem: undefined as unknown as Problem, facts: [] },
      diagnostics: [],
    };
  }
  const source: ReductionView['source'] = {
    problem: problems.source,
    facts: sortFacts(sourceFacts).map(asGroundFact),
  };
  const decide = async (problem: Problem, facts: string[], label: string) => {
    if (opts.solve === false) return {};
    if (isQuantified(problem)) {
      // the quantified solver gives an answer, and at most the move of the outermost block
      const q = await decideQuantified(problem, factsPart(facts, label, red.name), engine, {
        timeoutMs: limits.testCallTimeoutMs,
        budget: limits.quantifiedCalls,
        block: red.name,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const answer: Answer = q.answer === 'error' ? 'unknown' : q.answer;
      if (!q.move || (answer !== 'yes' && answer !== 'no')) return { answer };
      return { answer, witness: q.move.atoms, witnessNote: moveCaption(q.move, answer) };
    }
    const program = assembleDecision(problem, facts, label, red.name);
    const r = await engine.solve(
      { program: program.text, models: 1, project: true, timeoutMs: limits.testCallTimeoutMs },
      opts.signal,
    );
    const answer: Answer = r.status === 'sat' ? 'yes' : r.status === 'unsat' ? 'no' : 'unknown';
    const witness = r.models[0] ? sortFacts(r.models[0]).map(showTerm) : undefined;
    return { answer, ...(witness ? { witness } : {}) };
  };
  try {
    Object.assign(source, await decide(problems.source, sourceFacts, 'source instance'));
    const { parts, flat } = await expand(red, sourceFacts, ctx);
    const gadgetOf = new Map(parts.places.map((p) => [p.key, p.gadget.name]));
    const members = new Map<string, string[]>();
    for (const [element, prov] of flat.provenance) {
      const inst = prov.path[0];
      if (inst === undefined) continue;
      if (!members.has(inst)) members.set(inst, []);
      members.get(inst)!.push(element);
    }
    const groups: ViewGroup[] = parts.places.map((p) => ({
      instance: p.key,
      gadget: gadgetOf.get(p.key)!,
      elements: (members.get(p.key) ?? []).sort(),
    }));
    const target: NonNullable<ReductionView['target']> = {
      problem: problems.target,
      facts: flat.facts.map(asGroundFact),
      provenance: flat.provenance,
      groups,
      aliases: flat.aliases,
      ...(await decide(
        problems.target,
        flat.facts.map(showTerm),
        `target instance: the expansion of ${red.name}`,
      )),
    };
    return { status: 'ok', source, target, diagnostics: [] };
  } catch (e) {
    if (!(e instanceof ComposeError)) throw e;
    return { status: e.status, message: e.message, source, diagnostics: e.diagnostics };
  }
}

/**
 * Collapses gadget instances to one node each: every element of a collapsed
 * group becomes the element named by the instance. Facts that fall inside a
 * collapsed group disappear, except one kind fact for the node; facts that
 * cross its border keep their other ends. Returns the facts to draw and, for
 * overlays, the map from elements to what stands for them.
 */
export function collapseGroups(
  problem: Problem,
  facts: GroundFact[],
  groups: ViewGroup[],
  collapsed: ReadonlySet<string>,
): { facts: GroundFact[]; standsFor: Map<string, string> } {
  const standsFor = new Map<string, string>();
  for (const g of groups)
    if (collapsed.has(g.instance)) for (const e of g.elements) standsFor.set(e, g.instance);
  if (standsFor.size === 0) return { facts, standsFor };
  const nodes = new Set(collapsed);
  const out: GroundFact[] = [];
  const seen = new Set<string>();
  for (const f of facts) {
    const elems: string[] = [];
    const atom = mapElems(problem, f.atom, (e) => {
      const k = standsFor.get(showTerm(e));
      elems.push(k ?? showTerm(e));
      return k !== undefined ? parseTerm(k) : e;
    });
    // inside one collapsed group: only its first kind fact is kept, as the node
    const inside = elems.length > 0 && elems.every((e) => e === elems[0]) && nodes.has(elems[0]!);
    if (inside && (elems.length > 1 || atom.args.length > 1)) continue;
    const key = showTerm(atom);
    if (seen.has(key)) continue;
    if (inside) {
      const node = `node:${elems[0]}`;
      if (seen.has(node)) continue;
      seen.add(node);
    }
    seen.add(key);
    out.push(asGroundFact(atom));
  }
  return { facts: out, standsFor };
}

/** Witness atoms as drawn over a view with collapsed groups: atoms on hidden elements are left out. */
export function overlayAtoms(
  problem: Problem,
  atoms: string[],
  standsFor: ReadonlyMap<string, string>,
): string[] {
  if (standsFor.size === 0) return atoms;
  return atoms.filter((a) => {
    const t = parseTerm(a);
    if (t.t !== 'fun') return false;
    const decl = problem.witnessSig.find(
      (d) => d.name === t.name && d.args.length === t.args.length,
    );
    return !t.args.some((x, k) => decl?.args[k] === 'elem' && standsFor.has(showTerm(x)));
  });
}

/**
 * The atoms a witness map derived, as witness atoms that can be painted on
 * the target: `wit(A)` atoms with their element names resolved. `nowit`,
 * `st` and `nost` atoms have no drawing and are listed in the panel instead.
 */
export function derivedOverlay(
  target: Problem,
  derived: string[],
  aliases: ReadonlyMap<string, string>,
): string[] {
  const out: string[] = [];
  for (const d of derived) {
    const t = parseTerm(d);
    if (t.t !== 'fun' || t.name !== 'wit' || t.args.length !== 1) continue;
    const a = t.args[0]!;
    if (a.t !== 'fun') continue;
    const decl = target.witnessSig.find(
      (x) => x.name === a.name && x.args.length === a.args.length,
    );
    if (!decl) continue;
    const args = a.args.map((x, k) =>
      decl.args[k] === 'elem' ? parseTerm(aliases.get(showTerm(x)) ?? showTerm(x)) : x,
    );
    out.push(showTerm(fun(a.name, args)));
  }
  return out;
}
