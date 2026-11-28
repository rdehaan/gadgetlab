// Witness maps (spec §6, "Witness maps"). A reduction may carry up to four
// blocks, and every test checks the ones that exist:
//
//   forward concrete    source witness  ->  wit(A), nowit(A) over target witness atoms
//   forward abstract    source witness  ->  st(I,A), nost(I,A) over interface atoms
//   backward concrete   target witness (wit(A) facts, rep/2)  ->  source witness atoms
//   backward abstract   chosen interface states (st(I,A) facts)  ->  source witness atoms
//
// Each check is two solver calls: the map block on its input (exactly one
// answer set), then the check. A forward map is partial: it passes iff the
// target has a solution in which every `wit`/`st` atom holds and no
// `nowit`/`nost` atom does. A backward map is total: its derived atoms are
// the complete source witness, which must be a solution of the source instance.
import { firedAtoms, probesOf } from './coverage';
import type { SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import { ProgramBuilder, type AssembledProgram } from './assemble';
import type { Flattened } from './flatten';
import type { PredDecl, Problem, Reduction, SubBlock } from './model';
import type { GroundParts } from './parts';
import { bothSortFacts, factLines } from './reduction';
import { compareTerms, parseTerm, showTerm, type Term } from './term';
import { extendProgram } from './witness';

export type MapName =
  'forward concrete' | 'forward abstract' | 'backward concrete' | 'backward abstract';

export const MAP_NAMES: readonly MapName[] = [
  'forward concrete',
  'forward abstract',
  'backward concrete',
  'backward abstract',
];

/** What a map check needs of the test that runs it. */
export interface MapEnv {
  red: Reduction;
  source: Problem;
  target: Problem;
  /** Facts from alias expansion before only representative names are supplied. */
  aliasFacts: number;
  /** Check calls already made on this instance, by block and derived atoms. */
  memo?: Map<string, Promise<MapOutcome>>;
  /** M19: called with the numbers of the rules of a map block that fired on one input. */
  onFired?: ((block: string, fired: number[]) => void) | undefined;
  /** Solves with the test's timeout and signal; records the call for export. */
  solve(
    label: string,
    program: AssembledProgram,
    request: Omit<SolveRequest, 'program'>,
  ): Promise<SolveResult>;
}

export interface MapFailure {
  kind:
    | 'forward-not-extendable'
    | 'forward-not-solution'
    | 'backward-not-solution'
    | 'error'
    | 'unknown';
  message: string;
  /** The witness the map was applied to. */
  input: string[];
  /** The atoms the map derived, when it got that far. */
  derived?: string[];
}

export interface MapOutcome {
  failure?: MapFailure;
  /** Set when alias expansion hit its limit (backward concrete). */
  note?: string;
}

type Fun = Extract<Term, { t: 'fun' }>;

const sortAtoms = (atoms: string[]) => atoms.map(parseTerm).sort(compareTerms).map(showTerm);

const defined = (sig: PredDecl[]) =>
  sig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ') || '%';

const shown = (sig: PredDecl[]) =>
  '#show.\n' + (sig.map((d) => `#show ${d.name}/${d.args.length}.`).join(' ') || '%');

/** The program of a map block: sort facts, the source instance, `place/2`, its input, the block. */
function mapProgram(
  env: MapEnv,
  sub: SubBlock,
  source: string[],
  parts: GroundParts,
  inputLabel: string,
  input: string,
  projection: string,
): AssembledProgram {
  const b = new ProgramBuilder();
  bothSortFacts(b, env.source, env.target);
  b.generated('source instance', factLines(env.source, source), env.red.name);
  b.generated(
    `placements of ${env.red.name}`,
    ['#defined place/2.', ...parts.places.map((p) => `place(${p.gadget.name},${p.key}).`)].join(
      '\n',
    ),
    env.red.name,
  );
  b.generated(inputLabel, input, env.red.name);
  b.sub(env.red, sub);
  b.generated(`projection of \`${sub.name}\``, projection);
  if (env.onFired)
    b.generated('coverage probes: which rules fire on this input', probesOf(sub).lines);
  return b.build();
}

/** Runs a map block; it must have exactly one answer set (L06 at ground time). */
async function runMap(
  env: MapEnv,
  sub: SubBlock,
  program: AssembledProgram,
  input: string[],
): Promise<{ atoms: string[] } | { failure: MapFailure }> {
  const r = await env.solve(`\`${sub.name}\` map`, program, { models: 2 });
  if (r.status === 'unknown')
    return { failure: { kind: 'unknown', message: `\`${sub.name}\` timed out`, input } };
  if (r.status === 'error') {
    const first = r.diagnostics.find((d) => d.severity === 'error');
    return {
      failure: {
        kind: 'error',
        message: `clingo reported an error in \`${sub.name}\`${first ? `: ${first.message}` : ''}`,
        input,
      },
    };
  }
  if (r.models.length !== 1)
    return {
      failure: {
        kind: 'error',
        message: `\`${sub.name}\` has ${r.models.length ? 'several answer sets' : 'no answer set'} on this witness; it must have exactly one (L06)`,
        input,
      },
    };
  const { fired, rest } = firedAtoms(r.models[0]!);
  env.onFired?.(sub.name, fired);
  return { atoms: sortAtoms(rest) };
}

/** Splits atoms `yes(X)` and `no(X)` into their arguments. */
function split(
  atoms: string[],
  yes: string,
  no: string,
  arity: number,
): { yes: Term[][]; no: Term[][] } {
  const out = { yes: [] as Term[][], no: [] as Term[][] };
  for (const a of atoms) {
    const t = parseTerm(a);
    if (t.t !== 'fun' || t.args.length !== arity) continue;
    if (t.name === yes) out.yes.push(t.args);
    else if (t.name === no) out.no.push(t.args);
  }
  return out;
}

/** Different witnesses often derive the same atoms: the check is then made once. */
function once(
  env: MapEnv,
  name: MapName,
  derived: string[],
  input: string[],
  make: () => Promise<MapOutcome>,
): Promise<MapOutcome> {
  if (!env.memo) return make();
  const key = `${name}|${derived.join(' ')}`;
  let p = env.memo.get(key);
  if (!p) {
    p = make();
    env.memo.set(key, p);
  }
  return p.then((o) => (o.failure ? { ...o, failure: { ...o.failure, input } } : o));
}

function extendable(
  env: MapEnv,
  name: MapName,
  base: AssembledProgram,
  lines: string[],
  input: string[],
  derived: string[],
  total = false,
): Promise<MapOutcome> {
  return once(env, name, derived, input, () =>
    extendableNow(env, name, base, lines, input, derived, total),
  );
}

async function extendableNow(
  env: MapEnv,
  name: MapName,
  base: AssembledProgram,
  lines: string[],
  input: string[],
  derived: string[],
  total: boolean,
): Promise<MapOutcome> {
  const program = extendProgram(
    base,
    lines,
    total
      ? `atoms fixed by \`${name}\`, every other witness atom false (expect levin)`
      : `atoms fixed by \`${name}\``,
    env.red.name,
  );
  const r = await env.solve(
    total ? `\`${name}\`: is the map a solution?` : `\`${name}\`: is the map extendable?`,
    program,
    { models: 1 },
  );
  if (r.status === 'sat') return {};
  if (r.status === 'unsat')
    return {
      failure: total
        ? {
            kind: 'forward-not-solution',
            message:
              'forward map not a solution (concrete): with every other witness atom false, the derived atoms do not solve the target instance, as `expect levin` requires',
            input,
            derived,
          }
        : {
            kind: 'forward-not-extendable',
            message: `forward map not extendable (${name.split(' ')[1]}): no target solution agrees with the derived atoms`,
            input,
            derived,
          },
    };
  return {
    failure: {
      kind: r.status === 'unknown' ? 'unknown' : 'error',
      message:
        r.status === 'unknown'
          ? `checking \`${name}\` timed out`
          : `clingo reported an error while checking \`${name}\``,
      input,
      derived,
    },
  };
}

/**
 * `forward concrete`: derives `wit(A)` and `nowit(A)` from a source witness.
 * Each element name inside A is resolved to its class representative.
 */
export async function checkForwardConcrete(
  env: MapEnv,
  sub: SubBlock,
  source: string[],
  witness: string[],
  parts: GroundParts,
  flat: Flattened,
  targetProgram: AssembledProgram,
  /** `expect levin`: the derived atoms are the whole target witness. */
  total = false,
): Promise<MapOutcome> {
  const program = mapProgram(
    env,
    sub,
    source,
    parts,
    'source witness',
    defined(env.source.witnessSig) + '\n' + (witness.map((a) => `${a}.`).join(' ') || '%'),
    '#defined wit/1. #defined nowit/1.\n#show wit/1. #show nowit/1.',
  );
  const run = await runMap(env, sub, program, witness);
  if ('failure' in run) return run;
  const derived = run.atoms;
  const { yes, no } = split(derived, 'wit', 'nowit', 1);
  const lines: string[] = [];
  const resolve = (a: Term): string | MapFailure => {
    const decl =
      a.t === 'fun' && !a.neg
        ? env.target.witnessSig.find((d) => d.name === a.name && d.args.length === a.args.length)
        : undefined;
    if (!decl)
      return {
        kind: 'error',
        message: `\`${showTerm(a)}\` in \`forward concrete\` is not an atom over the witness signature of \`${env.target.name}\``,
        input: witness,
        derived,
      };
    const args: string[] = [];
    for (const [k, x] of (a as Fun).args.entries()) {
      if (decl.args[k] !== 'elem') {
        args.push(showTerm(x));
        continue;
      }
      const r = flat.aliases.get(showTerm(x));
      if (r === undefined)
        return {
          kind: 'error',
          message: `\`${showTerm(x)}\` in \`${showTerm(a)}\` (\`forward concrete\`) names no element of the target instance`,
          input: witness,
          derived,
        };
      args.push(r);
    }
    return args.length ? `${(a as Fun).name}(${args.join(',')})` : (a as Fun).name;
  };
  for (const [list, negative] of [
    [yes, false],
    [no, true],
  ] as const) {
    for (const [a] of list) {
      const r = resolve(a!);
      if (typeof r !== 'string') return { failure: r };
      lines.push(negative ? `:- ${r}.` : `:- not ${r}.`);
    }
  }
  if (total) {
    // every witness atom that the map does not derive is false
    lines.push('#defined gl_wit/1.');
    for (const line of lines.slice()) {
      const m = /^:- not (.*)\.$/.exec(line);
      if (m) lines.push(`gl_wit(${m[1]}).`);
    }
    for (const w of env.target.witnessSig) {
      const vars = w.args.map((_, k) => `X${k + 1}`);
      const atom = vars.length ? `${w.name}(${vars.join(',')})` : w.name;
      lines.push(`:- ${atom}, not gl_wit(${atom}).`);
    }
  }
  return extendable(env, 'forward concrete', targetProgram, lines, witness, derived, total);
}

/** `forward abstract`: derives `st(I,A)` and `nost(I,A)` from a source witness. */
export async function checkForwardAbstract(
  env: MapEnv,
  sub: SubBlock,
  source: string[],
  witness: string[],
  parts: GroundParts,
  instances: string[],
  abstractProgram: AssembledProgram,
): Promise<MapOutcome> {
  const program = mapProgram(
    env,
    sub,
    source,
    parts,
    'source witness',
    defined(env.source.witnessSig) + '\n' + (witness.map((a) => `${a}.`).join(' ') || '%'),
    '#defined st/2. #defined nost/2.\n#show st/2. #show nost/2.',
  );
  const run = await runMap(env, sub, program, witness);
  if ('failure' in run) return run;
  const derived = run.atoms;
  const { yes, no } = split(derived, 'st', 'nost', 2);
  const known = new Set(instances);
  const lines: string[] = [];
  for (const [list, negative] of [
    [yes, false],
    [no, true],
  ] as const) {
    for (const [inst, atom] of list) {
      const i = showTerm(inst!);
      if (!known.has(i))
        return {
          failure: {
            kind: 'error',
            message: `\`${i}\` in \`forward abstract\` is not a placed instance`,
            input: witness,
            derived,
          },
        };
      const c = `child(${i},${showTerm(atom!)})`;
      lines.push(negative ? `:- ${c}.` : `:- not ${c}.`);
    }
  }
  return extendable(env, 'forward abstract', abstractProgram, lines, witness, derived);
}

/** Checks that derived atoms, as the complete source witness, solve the source instance. */
function isSolution(
  env: MapEnv,
  name: MapName,
  sourceProgram: AssembledProgram,
  input: string[],
  derived: string[],
): Promise<MapOutcome> {
  return once(env, name, derived, input, () =>
    isSolutionNow(env, name, sourceProgram, input, derived),
  );
}

async function isSolutionNow(
  env: MapEnv,
  name: MapName,
  sourceProgram: AssembledProgram,
  input: string[],
  derived: string[],
): Promise<MapOutcome> {
  const lines = ['#defined gl_given/1.', ...derived.map((a) => `gl_given(${a}).`)];
  for (const w of env.source.witnessSig) {
    const vars = w.args.map((_, k) => `X${k + 1}`);
    const atom = vars.length ? `${w.name}(${vars.join(',')})` : w.name;
    lines.push(`:- ${atom}, not gl_given(${atom}).`, `:- gl_given(${atom}), not ${atom}.`);
  }
  const program = extendProgram(
    sourceProgram,
    lines,
    `the source witness derived by \`${name}\`, every other witness atom false`,
    env.red.name,
  );
  const r = await env.solve(`\`${name}\`: is the derived witness a solution?`, program, {
    models: 1,
  });
  if (r.status === 'sat') return {};
  if (r.status === 'unsat')
    return {
      failure: {
        kind: 'backward-not-solution',
        message: `backward map not a solution (${name.split(' ')[1]}): the derived atoms do not solve the source instance`,
        input,
        derived,
      },
    };
  return {
    failure: {
      kind: r.status === 'unknown' ? 'unknown' : 'error',
      message:
        r.status === 'unknown'
          ? `checking \`${name}\` timed out`
          : `clingo reported an error while checking \`${name}\``,
      input,
      derived,
    },
  };
}

/**
 * The `wit(A)` and `rep(N,R)` facts for `backward concrete`: each target
 * witness atom once per combination of names of its elements. Above the
 * limit, only representative-named facts are supplied.
 */
export function aliasFacts(
  target: Problem,
  witness: string[],
  aliases: Map<string, string>,
  limit: number,
): { lines: string[]; expanded: boolean; count: number } {
  const names = new Map<string, string[]>();
  for (const [n, r] of aliases) {
    if (!names.has(r)) names.set(r, []);
    names.get(r)!.push(n);
  }
  const atoms = witness.map(parseTerm) as Fun[];
  const choices = (a: Fun): string[][] => {
    const decl = target.witnessSig.find(
      (d) => d.name === a.name && d.args.length === a.args.length,
    );
    return a.args.map((x, k) => {
      const key = showTerm(x);
      return decl?.args[k] === 'elem' ? (names.get(key) ?? [key]) : [key];
    });
  };
  let count = 0;
  for (const a of atoms) count += choices(a).reduce((n, c) => n * c.length, 1);
  const expanded = count <= limit;
  const lines = ['#defined wit/1. #defined rep/2.'];
  for (const a of atoms) {
    if (!expanded) {
      lines.push(`wit(${showTerm(a)}).`);
      continue;
    }
    let combos: string[][] = [[]];
    for (const c of choices(a)) combos = combos.flatMap((p) => c.map((x) => [...p, x]));
    for (const args of combos)
      lines.push(`wit(${args.length ? `${a.name}(${args.join(',')})` : a.name}).`);
  }
  const reps = [...aliases].map(([n, r]) => `rep(${n},${r}).`);
  for (let k = 0; k < reps.length; k += 8) lines.push(reps.slice(k, k + 8).join(' '));
  return { lines, expanded, count };
}

/** `backward concrete`: derives a source witness from a target witness. */
export async function checkBackwardConcrete(
  env: MapEnv,
  sub: SubBlock,
  source: string[],
  witness: string[],
  parts: GroundParts,
  flat: Flattened,
  sourceProgram: AssembledProgram,
): Promise<MapOutcome> {
  const facts = aliasFacts(env.target, witness, flat.aliases, env.aliasFacts);
  const program = mapProgram(
    env,
    sub,
    source,
    parts,
    facts.expanded
      ? 'target witness, once per combination of element names, and rep/2'
      : 'target witness over representative names only, and rep/2',
    facts.lines.join('\n'),
    defined(env.source.witnessSig) + '\n' + shown(env.source.witnessSig),
  );
  const note = facts.expanded
    ? undefined
    : `alias expansion would give ${facts.count} facts, above the limit of ${env.aliasFacts}: only representative-named \`wit\` facts are supplied, so \`backward concrete\` must use \`rep/2\``;
  const run = await runMap(env, sub, program, witness);
  if ('failure' in run) return { ...run, ...(note ? { note } : {}) };
  const out = await isSolution(env, 'backward concrete', sourceProgram, witness, run.atoms);
  return { ...out, ...(note ? { note } : {}) };
}

/** `backward abstract`: derives a source witness from the chosen interface states. */
export async function checkBackwardAbstract(
  env: MapEnv,
  sub: SubBlock,
  source: string[],
  /** `child(I,A)` atoms: one chosen interface state per placed gadget. */
  witness: string[],
  parts: GroundParts,
  sourceProgram: AssembledProgram,
): Promise<MapOutcome> {
  const st = witness.flatMap((a) => {
    const t = parseTerm(a);
    return t.t === 'fun' && t.name === 'child' && t.args.length === 2
      ? [`st(${showTerm(t.args[0]!)},${showTerm(t.args[1]!)}).`]
      : [];
  });
  const program = mapProgram(
    env,
    sub,
    source,
    parts,
    'chosen interface states',
    ['#defined st/2.', ...st].join('\n'),
    defined(env.source.witnessSig) + '\n' + shown(env.source.witnessSig),
  );
  const run = await runMap(env, sub, program, witness);
  if ('failure' in run) return run;
  return isSolution(env, 'backward abstract', sourceProgram, witness, run.atoms);
}
