// The formula view (M15): a renderer for CNF-like problems, chosen by a view
// line
//
//   formula <clause>(C) <lit>(C, …, X, …, S, …) <var>(X) … <pos> <neg>.
//
// It names the clause predicate, the literal predicate (with the clause C,
// the variable X, the sign S and optionally an integer position), one or more
// variable predicates (one per quantifier block, in order) and the two sign
// values. The view draws one row per clause with its literals as chips,
// colours literals by the witness, and groups variables by their predicate.
// Its edits are ordinary edit operations (`EditOp`) for `editBlock`: add a
// clause, add a literal, flip a sign, remove a literal or a clause.
import type { EditOp } from './edits';
import { freshName, kindPrefix } from './edits';
import type { PredDecl, Problem } from './model';
import { compareTerms, parseTerm, showTerm, type Term } from './term';

/** A parsed `formula` view line. */
export interface FormulaSpec {
  clause: string;
  lit: {
    pred: string;
    arity: number;
    clause: number;
    variable: number;
    sign: number;
    index?: number;
  };
  /** Variable predicates, one per group (quantifier block), in the order written. */
  vars: string[];
  pos: string;
  neg: string;
  /** The witness predicate that holds the true variables: unary on elements, found by signature. */
  truth?: string;
}

/** Why a formula line does not fit the signature, or the spec. */
export function formulaSpecOf(
  problem: Problem,
  atoms: { name: string; vars: string[] }[],
  values: string[],
): FormulaSpec | string {
  if (atoms.length < 3) return 'expected `formula clause(C) lit(C,I,X,S) var(X) pos neg.`';
  if (values.length !== 2) return 'expected the two sign values after the atoms, such as `pos neg`';
  const decl = (a: { name: string; vars: string[] }): PredDecl | undefined =>
    problem.instanceSig.find((d) => d.name === a.name && d.args.length === a.vars.length);
  const [c, l, ...vs] = atoms;
  const cd = decl(c!);
  if (!cd || cd.args.length !== 1 || cd.args[0] !== 'elem')
    return `\`${c!.name}/${c!.vars.length}\` must be a unary \`elem\` predicate of the instance signature (the clauses)`;
  const ld = decl(l!);
  if (!ld) return `\`${l!.name}/${l!.vars.length}\` is not in the instance signature`;
  const vds = vs.map((v) => [v, decl(v)] as const);
  for (const [v, d] of vds)
    if (!d || d.args.length !== 1 || d.args[0] !== 'elem')
      return `\`${v.name}/${v.vars.length}\` must be a unary \`elem\` predicate of the instance signature (the variables)`;
  const cv = c!.vars[0]!;
  const xv = vs[0]!.vars[0]!;
  if (vs.some((v) => v.vars[0] !== xv)) return 'the variable atoms must use the same variable';
  const clause = l!.vars.indexOf(cv);
  const variable = l!.vars.indexOf(xv);
  if (clause < 0 || ld.args[clause] !== 'elem')
    return `the literal atom must have the clause variable \`${cv}\` as an \`elem\` argument`;
  if (variable < 0 || ld.args[variable] !== 'elem')
    return `the literal atom must have the variable \`${xv}\` as an \`elem\` argument`;
  const [pos, neg] = values as [string, string];
  let sign = -1;
  let index: number | undefined;
  ld.args.forEach((sort, k) => {
    if (k === clause || k === variable) return;
    const sortValues = problem.sorts.get(sort)?.map(showTerm) ?? [];
    if (sortValues.includes(pos) && sortValues.includes(neg)) sign = k;
    else if (sort === 'int' && index === undefined) index = k;
  });
  if (sign < 0)
    return `the literal atom needs an argument of a sort with the values \`${pos}\` and \`${neg}\``;
  const truth = problem.witnessSig.find((d) => d.args.length === 1 && d.args[0] === 'elem')?.name;
  return {
    clause: c!.name,
    lit: {
      pred: l!.name,
      arity: l!.vars.length,
      clause,
      variable,
      sign,
      ...(index !== undefined ? { index } : {}),
    },
    vars: vs.map((v) => v.name),
    pos,
    neg,
    ...(truth ? { truth } : {}),
  };
}

export interface FormulaLiteral {
  /** The literal's fact, canonical. */
  fact: string;
  variable: string;
  positive: boolean;
  /** The position argument, when the literal predicate has one. */
  index?: number;
  /** Under the witness: the literal's truth value. */
  value?: boolean;
}

export interface FormulaClause {
  name: string;
  literals: FormulaLiteral[];
  /** Under the witness: some literal is true. */
  satisfied?: boolean;
}

export interface FormulaScene {
  /** The variables of each group (variable predicate), in term order. */
  groups: { pred: string; variables: { name: string; value?: boolean }[] }[];
  clauses: FormulaClause[];
  /** True if a witness was given. */
  painted: boolean;
}

const fun = (t: Term) => (t.t === 'fun' ? t : undefined);

/** The formula drawn from ground instance facts, and a witness if one is given. */
export function formulaScene(spec: FormulaSpec, facts: string[], witness?: string[]): FormulaScene {
  const terms = facts.map(parseTerm).flatMap((t) => (fun(t) ? [fun(t)!] : []));
  const truth = witness
    ? new Set(
        witness.map(parseTerm).flatMap((t) => {
          const f = fun(t);
          return f && f.name === spec.truth && f.args.length === 1 ? [showTerm(f.args[0]!)] : [];
        }),
      )
    : undefined;
  const value = (x: string) => (truth ? truth.has(x) : undefined);
  const groups = spec.vars.map((pred) => ({
    pred,
    variables: terms
      .filter((t) => t.name === pred && t.args.length === 1)
      .map((t) => t.args[0]!)
      .sort(compareTerms)
      .map(showTerm)
      .map((name) => ({ name, ...(truth ? { value: value(name) } : {}) })),
  }));
  const clauses = new Map<string, FormulaClause>();
  const clauseTerms = terms
    .filter((t) => t.name === spec.clause && t.args.length === 1)
    .map((t) => t.args[0]!)
    .sort(compareTerms);
  for (const c of clauseTerms) clauses.set(showTerm(c), { name: showTerm(c), literals: [] });
  for (const t of terms) {
    if (t.name !== spec.lit.pred || t.args.length !== spec.lit.arity) continue;
    const c = showTerm(t.args[spec.lit.clause]!);
    const x = showTerm(t.args[spec.lit.variable]!);
    const s = showTerm(t.args[spec.lit.sign]!);
    const ix = spec.lit.index !== undefined ? t.args[spec.lit.index] : undefined;
    const positive = s === spec.pos;
    if (!positive && s !== spec.neg) continue;
    if (!clauses.has(c)) clauses.set(c, { name: c, literals: [] });
    const v = value(x);
    clauses.get(c)!.literals.push({
      fact: showTerm(t),
      variable: x,
      positive,
      ...(ix?.t === 'num' ? { index: ix.v } : {}),
      ...(v !== undefined ? { value: positive ? v : !v } : {}),
    });
  }
  for (const cl of clauses.values()) {
    cl.literals.sort(
      (a, b) =>
        (a.index ?? 0) - (b.index ?? 0) || compareTerms(parseTerm(a.fact), parseTerm(b.fact)),
    );
    if (truth) cl.satisfied = cl.literals.some((l) => l.value);
  }
  return { groups, clauses: [...clauses.values()], painted: Boolean(truth) };
}

/** All element names in a scene, for fresh names. */
function taken(scene: FormulaScene): Set<string> {
  return new Set([
    ...scene.clauses.map((c) => c.name),
    ...scene.groups.flatMap((g) => g.variables.map((v) => v.name)),
  ]);
}

/** The literal fact for a clause, variable, sign and position. */
function litFact(
  spec: FormulaSpec,
  clause: string,
  variable: string,
  positive: boolean,
  index: number,
): string {
  const args: string[] = new Array<string>(spec.lit.arity).fill('_');
  args[spec.lit.clause] = clause;
  args[spec.lit.variable] = variable;
  args[spec.lit.sign] = positive ? spec.pos : spec.neg;
  if (spec.lit.index !== undefined) args[spec.lit.index] = String(index);
  if (args.includes('_'))
    throw new Error('the literal predicate has an argument the formula view cannot fill in');
  return `${spec.lit.pred}(${args.join(',')})`;
}

/** Edit: a new clause, empty. */
export function formulaAddClause(spec: FormulaSpec, scene: FormulaScene): EditOp[] {
  return [
    { op: 'add', facts: [`${spec.clause}(${freshName(kindPrefix(spec.clause), taken(scene))})`] },
  ];
}

/** Edit: a new variable of a group (by default the first). */
export function formulaAddVariable(spec: FormulaSpec, scene: FormulaScene, group = 0): EditOp[] {
  const pred = spec.vars[group] ?? spec.vars[0]!;
  return [{ op: 'add', facts: [`${pred}(${freshName(kindPrefix(pred), taken(scene))})`] }];
}

/** Edit: a literal of a variable in a clause, at the next free position. */
export function formulaAddLiteral(
  spec: FormulaSpec,
  scene: FormulaScene,
  clause: string,
  variable: string,
  positive = true,
): EditOp[] {
  const c = scene.clauses.find((x) => x.name === clause);
  const used = new Set((c?.literals ?? []).map((l) => l.index));
  let index = 1;
  while (used.has(index)) index++;
  return [{ op: 'add', facts: [litFact(spec, clause, variable, positive, index)] }];
}

/** Edit: flip the sign of a literal. */
export function formulaFlip(spec: FormulaSpec, literal: FormulaLiteral, clause: string): EditOp[] {
  return [
    {
      op: 'replace',
      fact: literal.fact,
      by: litFact(spec, clause, literal.variable, !literal.positive, literal.index ?? 1),
    },
  ];
}

/** Edit: remove a literal. */
export function formulaRemoveLiteral(literal: FormulaLiteral): EditOp[] {
  return [{ op: 'remove', facts: [literal.fact] }];
}

/** Edit: remove a clause with its literals. */
export function formulaRemoveClause(spec: FormulaSpec, clause: FormulaClause): EditOp[] {
  return [
    {
      op: 'remove',
      facts: [`${spec.clause}(${clause.name})`, ...clause.literals.map((l) => l.fact)],
    },
  ];
}
