// Program assembly with source maps (spec §3, "Program assembly"). Every
// check builds one clingo program from parts in a fixed order, and keeps,
// for every line of it, where that line came from. Clingo's messages are
// mapped back to the user's own file, line and column.
import { isNoteLine } from './notes';
import type { Diagnostic } from '@gadgetlab/engine/api';
import {
  getBlock,
  isQuantified,
  type Block,
  type Contract,
  type Gadget,
  type Problem,
  type Project,
  type ProjectDiagnostic,
  type SubBlock,
} from './model';
import { byteColToCharCol, type SourceFile } from './source';
import { showTerm } from './term';

export type LineOrigin =
  | {
      kind: 'user';
      file: SourceFile;
      block: string;
      sub: string;
      /** The line in the project file. */
      line: number;
      /** Columns before the assembled line's text on that line (the body may start mid-line). */
      colOffset: number;
    }
  | { kind: 'generated'; label: string; block?: string };

export interface AssembledProgram {
  text: string;
  /** One entry per line of `text`. */
  origins: LineOrigin[];
  /** Constants passed as `-c name=value`. */
  consts: Record<string, number>;
}

/** Some lines of a program with their origins: a piece that several programs share. */
export interface ProgramPart {
  lines: string[];
  origins: LineOrigin[];
}

/** Builds a program line by line, recording each line's origin. */
export class ProgramBuilder {
  private readonly lines: string[] = [];
  private readonly origins: LineOrigin[] = [];

  generated(label: string, text: string, block?: string): this {
    for (const line of text.split('\n')) {
      this.lines.push(line);
      this.origins.push({ kind: 'generated', label, ...(block ? { block } : {}) });
    }
    return this;
  }

  /** Copies a sub-block body verbatim, starting on a fresh line. */
  sub(block: Block, sub: SubBlock): this {
    const p = sub.file.position(sub.bodyStart);
    sub.body.split('\n').forEach((line, i) => {
      // review notes (M19) are comments that no check reads: leave them out, so they change no fingerprint
      if (isNoteLine(line)) return;
      this.lines.push(line);
      this.origins.push({
        kind: 'user',
        file: sub.file,
        block: block.name,
        sub: sub.name,
        line: p.line + i,
        colOffset: i === 0 ? p.col - 1 : 0,
      });
    });
    return this;
  }

  /** Appends lines that carry their origins already (see `ProgramPart`). */
  part(part: ProgramPart): this {
    this.lines.push(...part.lines);
    this.origins.push(...part.origins);
    return this;
  }

  /** The lines so far, as a part of another program. */
  asPart(): ProgramPart {
    return { lines: [...this.lines], origins: [...this.origins] };
  }

  build(consts: Record<string, number> = {}): AssembledProgram {
    return { text: this.lines.join('\n') + '\n', origins: [...this.origins], consts };
  }
}

/** `color(r). color(g). color(b).`, one line per sort. */
export function sortFacts(problem: Problem): string {
  return [...problem.sorts]
    .map(([name, values]) => values.map((v) => `${name}(${showTerm(v)}).`).join(' '))
    .join('\n');
}

/**
 * Default observe rules (spec §3): for each witness predicate with exactly one
 * `elem` argument, `state(P, w(V1,…,Vn)) :- port(P), w(…P…).`
 */
export function defaultObserveRules(problem: Problem): string {
  const rules: string[] = [];
  for (const w of problem.witnessSig) {
    const elems = w.args.flatMap((a, k) => (a === 'elem' ? [k] : []));
    if (elems.length !== 1) continue;
    const vars = w.args.map((_, k) => (k === elems[0] ? 'P' : `V${k + 1}`));
    const others = vars.filter((v) => v !== 'P');
    const value = others.length ? `${w.name}(${others.join(',')})` : w.name;
    rules.push(`state(P,${value}) :- port(P), ${w.name}(${vars.join(',')}).`);
  }
  return rules.join('\n');
}

/**
 * The problem's encoding for open fragments: `fragment` if present, else
 * `encoding`, else the flattened reading of quantified blocks (spec §7),
 * which treats every block as existential.
 */
export function fragmentSubs(problem: Problem): SubBlock[] {
  const fragment = problem.subs.find((s) => s.name === 'fragment');
  if (fragment) return [fragment];
  const encoding = problem.subs.find((s) => s.name === 'encoding');
  if (encoding) return [encoding];
  if (isQuantified(problem)) {
    return problem.subs.filter(
      (s) => s.name === 'exists' || s.name === 'forall' || s.name === 'check',
    );
  }
  return [];
}

const SORT_FACTS = 'sort facts of ';
const DECLARED = 'instance predicates of ';

/**
 * Adds `#defined` lines for a problem's instance signature to a fragment
 * program: a gadget need not use every instance predicate, and clingo should
 * not remark on the ones it leaves out.
 */
export function declareInstance(b: ProgramBuilder, problem: Problem): void {
  const text = problem.instanceSig.map((d) => `#defined ${d.name}/${d.args.length}.`).join(' ');
  if (text) b.generated(`${DECLARED}${problem.name}`, text, problem.name);
}
const DEFAULT_OBSERVE = 'default observe rules of ';
const PROJECTION = 'interface projection';

/**
 * Splits the relation program of a concrete side (`assembleGadget`,
 * `assembleFlattened`) for the quantified reading (spec §7): `instance` is
 * what every level sees (facts and port facts), and `check` is what is added
 * to the final check (observe rules and `assuming`). The problem's own
 * encoding, the sort facts and the projection are left out: the quantified
 * solver supplies them.
 */
export function quantifiedParts(
  base: AssembledProgram,
  problem: Problem,
): { instance: ProgramPart; check: ProgramPart } {
  const instance: ProgramPart = { lines: [], origins: [] };
  const check: ProgramPart = { lines: [], origins: [] };
  const lines = base.text.split('\n').slice(0, -1);
  lines.forEach((line, k) => {
    const o = base.origins[k]!;
    let to: ProgramPart | undefined = instance;
    if (o.kind === 'user') {
      if (o.block === problem.name && o.sub !== 'observe') to = undefined;
      else if (o.sub === 'observe' || o.sub === 'assuming') to = check;
    } else if (
      o.label.startsWith(SORT_FACTS) ||
      o.label.startsWith(DECLARED) ||
      o.label === PROJECTION
    )
      to = undefined;
    else if (o.label.startsWith(DEFAULT_OBSERVE)) to = check;
    if (!to) return;
    to.lines.push(line);
    to.origins.push(o);
  });
  return { instance, check };
}

export const INTERFACE_SHOW =
  '#defined state/2. #defined summary/2.\n#show state/2. #show summary/2.';

/** A block whose `assuming` sub-block restricts the solutions considered (spec §4). */
export type Assuming = Contract | Extract<Block, { kind: 'property' }>;

/**
 * Assembles the interface-relation program of a concrete gadget (spec §2):
 * sort facts, fragment encoding, facts, port facts, observe rules, the
 * `assuming` constraints of a property or contract if given, and the
 * projection onto `state/2` and `summary/2`.
 */
export function assembleGadget(
  project: Project,
  gadget: Gadget,
  assuming?: Assuming,
): AssembledProgram {
  const problem = getBlock(project, gadget.problem.name, 'problem');
  if (!problem)
    throw new Error(
      `gadget \`${gadget.name}\` refers to unknown problem \`${gadget.problem.name}\``,
    );
  const b = new ProgramBuilder();
  b.generated(`${SORT_FACTS}${problem.name}`, sortFacts(problem), problem.name);
  declareInstance(b, problem);
  for (const sub of fragmentSubs(problem)) b.sub(problem, sub);
  const facts = gadget.subs.find((s) => s.name === 'facts');
  if (facts) b.sub(gadget, facts);
  b.generated(
    `port facts of ${gadget.name}`,
    gadget.ports.map((p) => `port(${p.key}).`).join(' '),
    gadget.name,
  );
  const observe = [problem, gadget].flatMap((x) =>
    x.subs.filter((s) => s.name === 'observe').map((s) => [x, s] as const),
  );
  if (observe.length) for (const [x, s] of observe) b.sub(x, s);
  else b.generated(`${DEFAULT_OBSERVE}${problem.name}`, defaultObserveRules(problem), problem.name);
  const assume = assuming?.subs.find((s) => s.name === 'assuming');
  if (assuming && assume) b.sub(assuming, assume);
  b.generated(PROJECTION, INTERFACE_SHOW);
  return b.build(Object.fromEntries(gadget.params.map((p) => [p.name, p.value])));
}

/** A literal of a query, ground, as clingo body text. */
export interface QueryLiteral {
  text: string;
  /** Asks for the literal to be false: emitted as `gl_n(k) :- text.` and `not gl_n(k)`. */
  negate?: boolean;
}

/**
 * A satisfiability query on a relation program (spec §4, step 2): the base
 * program plus `gl_q :- L1, …, Ln.` and `:- not gl_q.`, which keeps exactly
 * the answer sets in which every literal holds. The witness predicates are
 * shown beside the interface atoms, so a model is a witness.
 */
export function assembleQuery(
  base: AssembledProgram,
  literals: QueryLiteral[],
  witnessSig: { name: string; args: unknown[] }[],
  label: string,
  block: string,
): AssembledProgram {
  const lines = queryLines(literals);
  const shows = witnessSig.map((w) => `#show ${w.name}/${w.args.length}.`).join(' ');
  if (shows) lines.push(shows);
  // the base text ends with a newline; drop the empty last line before appending
  const baseLines = base.text.split('\n').slice(0, -1);
  return {
    text: [...baseLines, ...lines].join('\n') + '\n',
    origins: [
      ...base.origins.slice(0, baseLines.length),
      ...lines.map(() => ({ kind: 'generated' as const, label, block })),
    ],
    consts: base.consts,
  };
}

/** The lines of a query: `gl_q` holds iff every literal does, and `gl_q` is required. */
export function queryLines(literals: QueryLiteral[]): string[] {
  const lines: string[] = [];
  const body: string[] = [];
  literals.forEach((l, k) => {
    if (l.negate) {
      lines.push(`gl_n(${k + 1}) :- ${l.text}.`);
      body.push(`not gl_n(${k + 1})`);
    } else body.push(l.text);
  });
  lines.push(body.length ? `gl_q :- ${body.join(', ')}.` : 'gl_q.');
  lines.push(':- not gl_q.');
  return lines;
}

/**
 * The lines that turn an explicit list of interface states into a program
 * whose projected answer sets are exactly those states: a choice of one row,
 * `1 { gl_pick(R) : gl_row(R) } 1.`, and one rule `A :- gl_pick(k).` per
 * atom. Constraints added after them (`assuming`) filter the rows.
 */
export function tableLines(rows: string[][]): string {
  return [
    rows.length ? `gl_row(1..${rows.length}).` : '#defined gl_row/1.',
    '1 { gl_pick(R) : gl_row(R) } 1.',
    ...rows.flatMap((row, k) => row.map((a) => `${a} :- gl_pick(${k + 1}).`)),
  ].join('\n');
}

/**
 * Assembles the program whose projected answer sets are a contract's
 * allowed interface states (spec §4): sort facts, the gadget's port facts,
 * the `spec` body or the `table` rows, the `assuming` constraints, and the
 * interface projection. A table becomes a choice of exactly one row (see
 * `tableLines`), so `assuming` filters tables through clingo as it filters
 * specs. `extra` adds the `assuming` of a property or contract that uses the
 * contract as the relation of a stub.
 */
export function assembleContract(
  project: Project,
  contract: Contract,
  extra?: Assuming,
): AssembledProgram {
  const gadget = getBlock(project, contract.gadget.name, 'gadget');
  if (!gadget) throw new Error(`contract \`${contract.name}\` refers to an unknown gadget`);
  const problem = getBlock(project, gadget.problem.name, 'problem');
  if (!problem)
    throw new Error(
      `gadget \`${gadget.name}\` refers to unknown problem \`${gadget.problem.name}\``,
    );
  const b = new ProgramBuilder();
  b.generated(`${SORT_FACTS}${problem.name}`, sortFacts(problem), problem.name);
  b.generated(
    `port facts of ${gadget.name}`,
    gadget.ports.map((p) => `port(${p.key}).`).join(' '),
    gadget.name,
  );
  const spec = contract.subs.find((s) => s.name === 'spec');
  if (spec) b.sub(contract, spec);
  else b.generated(`table of ${contract.name}`, tableLines(contract.table ?? []), contract.name);
  const assume = contract.subs.find((s) => s.name === 'assuming');
  if (assume) b.sub(contract, assume);
  const more =
    extra && extra !== contract ? extra.subs.find((s) => s.name === 'assuming') : undefined;
  if (extra && more) b.sub(extra, more);
  b.generated(PROJECTION, INTERFACE_SHOW);
  return b.build(Object.fromEntries(gadget.params.map((p) => [p.name, p.value])));
}

/** Maps engine diagnostics, positioned in the assembled text, to project positions. */
export function mapDiagnostics(
  program: AssembledProgram,
  diags: Diagnostic[],
  fallbackBlock: string,
): ProjectDiagnostic[] {
  const lines = program.text.split('\n');
  return diags.map((d): ProjectDiagnostic => {
    const base = { severity: d.severity, source: 'clingo' as const };
    const origin = d.line !== undefined ? program.origins[d.line - 1] : undefined;
    if (!origin) return { ...base, message: d.message, block: fallbackBlock };
    if (origin.kind === 'generated') {
      return {
        ...base,
        message: `${d.message} (in the ${origin.label})`,
        block: origin.block ?? fallbackBlock,
      };
    }
    const col = origin.colOffset + byteColToCharCol(lines[d.line! - 1] ?? '', d.col ?? 1);
    const out: ProjectDiagnostic = {
      ...base,
      message: d.message,
      file: origin.file.name,
      line: origin.line,
      col,
      block: origin.block,
    };
    const endOrigin = d.endLine !== undefined ? program.origins[d.endLine - 1] : undefined;
    if (
      endOrigin?.kind === 'user' &&
      endOrigin.file === origin.file &&
      endOrigin.sub === origin.sub
    ) {
      out.endLine = endOrigin.line;
      out.endCol =
        endOrigin.colOffset + byteColToCharCol(lines[d.endLine! - 1] ?? '', d.endCol ?? 1);
    }
    return out;
  });
}
