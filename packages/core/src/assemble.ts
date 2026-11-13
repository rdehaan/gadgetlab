// Program assembly with source maps (spec §3, "Program assembly"). Every
// check builds one clingo program from parts in a fixed order, and keeps,
// for every line of it, where that line came from. Clingo's messages are
// mapped back to the user's own file, line and column.
import type { Diagnostic } from '@gadgetlab/engine/api';
import {
  getBlock,
  isQuantified,
  type Block,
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

export const INTERFACE_SHOW =
  '#defined state/2. #defined summary/2.\n#show state/2. #show summary/2.';

/**
 * Assembles the interface-relation program of a concrete gadget (spec §2):
 * sort facts, fragment encoding, facts, port facts, observe rules, and the
 * projection onto `state/2` and `summary/2`.
 */
export function assembleGadget(project: Project, gadget: Gadget): AssembledProgram {
  const problem = getBlock(project, gadget.problem.name, 'problem');
  if (!problem)
    throw new Error(
      `gadget \`${gadget.name}\` refers to unknown problem \`${gadget.problem.name}\``,
    );
  const b = new ProgramBuilder();
  b.generated(`sort facts of ${problem.name}`, sortFacts(problem), problem.name);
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
  else
    b.generated(
      `default observe rules of ${problem.name}`,
      defaultObserveRules(problem),
      problem.name,
    );
  b.generated('interface projection', INTERFACE_SHOW);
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
