// The project model: typed blocks as written in a `.gdg` file (spec §3).
import type { Domain, Formula } from './formula';
import type { Bound } from './parameter';
import type { SourceFile, Span } from './source';
import type { Statement } from './statements';
import type { Term } from './term';

export type BlockKind =
  | 'problem'
  | 'instance'
  | 'gadget'
  | 'contract'
  | 'property'
  | 'implement'
  | 'reduction'
  | 'test'
  | 'synthesis'
  | 'generator';

export const BLOCK_KINDS: readonly BlockKind[] = [
  'problem',
  'instance',
  'gadget',
  'contract',
  'property',
  'implement',
  'reduction',
  'test',
  'synthesis',
  'generator',
];

/** A reference to another block by name, with where it is written. */
export interface Ref {
  name: string;
  span: Span;
}

export interface SubBlock {
  /** `facts`, or a two-word name such as `forward concrete`. */
  name: string;
  nameSpan: Span;
  /** The text between the braces, exactly as written. */
  body: string;
  /** The same text, with comments, strings and scripts blanked. */
  masked: string;
  /** Offset of the first body character (just after `{`) in the file. */
  bodyStart: number;
  file: SourceFile;
  /** Cached statements of the body (see `statementsOf`). */
  statements?: Statement[];
}

/** A statement of the block layer inside a block body, such as `mode both.` */
export interface LayerStatement {
  words: string[];
  text: string;
  span: Span;
}

interface BlockBase {
  name: string;
  nameSpan: Span;
  /** The whole block, from its keyword to its closing brace or full stop. */
  span: Span;
  file: SourceFile;
  /** Blocks from included files are read-only. */
  readOnly: boolean;
  subs: SubBlock[];
  /** Layer statements in the body: `mode`, test options, `instances from`. */
  statements: LayerStatement[];
}

/** A predicate declaration in an `instance` or `witness` sub-block. */
export interface PredDecl {
  name: string;
  /** Argument sorts: `elem`, `int` or a declared sort name. */
  args: string[];
  span: Span;
}

export interface Problem extends BlockBase {
  kind: 'problem';
  /** Declared value sorts, such as `color = {r, g, b}`. */
  sorts: Map<string, Term[]>;
  instanceSig: PredDecl[];
  witnessSig: PredDecl[];
  /**
   * The parameter (M16): `parameter k.` names an instance fact `k(K)`;
   * `parameter { … }` derives `param(N)` from the instance.
   */
  parameter?: { kind: 'fact'; pred: string; span: Span } | { kind: 'rules'; span: Span };
}

/**
 * The known answer of an `instance` block (added in M14): `expect yes.`,
 * `expect no.` and `expect count N.`, each at most once.
 */
export interface KnownAnswer {
  answer?: 'yes' | 'no';
  /** Solutions, projected onto the witness signature. */
  count?: number;
  /** The `expect` statements, for diagnostics. */
  spans: Span[];
}

export interface Instance extends BlockBase {
  kind: 'instance';
  problem: Ref;
  /** Present when the block states its answer. */
  expect?: KnownAnswer;
}

export interface Port {
  term: Term;
  /** The port's canonical text, such as `in(1)`. */
  key: string;
  span: Span;
}

export interface Gadget extends BlockBase {
  kind: 'gadget';
  problem: Ref;
  variant: 'concrete' | 'composite' | 'stub';
  params: { name: string; value: number; span: Span }[];
  ports: Port[];
  /** The `mode` statement of a composite; `both` when absent. */
  mode: 'both' | 'abstract' | 'concrete';
}

export interface Contract extends BlockBase {
  kind: 'contract';
  gadget: Ref;
  mode: 'exact' | 'sound' | 'complete';
  /**
   * The rows of a `table` body (spec §3, "Table syntax"): each row lists its
   * interface atoms, canonical and sorted. Absent when there is no `table`.
   */
  table?: string[][];
}

export interface Property extends BlockBase {
  kind: 'property';
  gadget: Ref;
  /** The `for` clause: parameter sweeps. `ast` is absent when the domain does not parse. */
  sweeps: { param: string; domain: string; span: Span; ast?: Domain }[];
  /** The formula without its final full stop. `ast` is absent when it does not parse. */
  formula?: { text: string; span: Span; ast?: Formula };
}

export interface Implement extends BlockBase {
  kind: 'implement';
  stub: Ref;
  gadget: Ref;
  /** `with <stub port> -> <gadget port>, …` */
  renaming: { from: string; to: string; span: Span }[];
}

/**
 * A `depends <target preds> on <source preds>.` statement of a reduction: the
 * image restricted to the target predicates is a function of the source
 * instance restricted to the source predicates (compilability and
 * prediction-preserving reductions). `on nothing` makes the list empty.
 */
export interface Depends {
  targets: Ref[];
  sources: Ref[];
  text: string;
  span: Span;
}

/**
 * A claim of a reduction about its image (M16): `parameter <= <bound>.` or
 * `size [facts|elements] <= <bound>.`, with a bound over k and n.
 */
export interface ImageClaim {
  kind: 'parameter' | 'size';
  measure: 'facts' | 'elements';
  /** The bound as written, after `<=`. */
  bound: string;
  /** Absent when the bound does not parse. */
  ast?: Bound;
  text: string;
  span: Span;
}

export interface Reduction extends BlockBase {
  kind: 'reduction';
  source: Ref;
  target: Ref;
  depends: Depends[];
  claims: ImageClaim[];
}

/** The values of a test's `expect` option; several may be given, separated by commas. */
export const EXPECT_VALUES = [
  'equivalent',
  'yes_to_yes',
  'no_to_no',
  'parsimonious',
  'levin',
  'pls',
] as const;
export type ExpectValue = (typeof EXPECT_VALUES)[number];

/** Why a combination of `expect` values is not allowed, or undefined if it is. */
export function expectProblem(values: string[]): string | undefined {
  const dup = values.find((v, k) => values.indexOf(v) !== k);
  if (dup) return `\`${dup}\` is given twice in \`expect\``;
  const directions = values.filter((v) => ['equivalent', 'yes_to_yes', 'no_to_no'].includes(v));
  if (directions.length > 1)
    return `\`expect\` takes at most one of equivalent, yes_to_yes and no_to_no`;
  if (values.includes('pls') && values.length > 1)
    return '`expect pls` cannot be combined with other values: a PLS reduction is checked by its backward map';
  const strong = values.find((v) => v === 'parsimonious' || v === 'levin');
  if (strong && directions.length && directions[0] !== 'equivalent')
    return `\`${strong}\` includes \`equivalent\`, so it cannot be combined with \`${directions[0]}\``;
  return undefined;
}

export interface TestOption {
  name: string;
  args: string[];
  span: Span;
}

export interface Test extends BlockBase {
  kind: 'test';
  /**
   * What the test is on: a reduction, or (since M14) a problem, whose encoding
   * is then compared with its `reference`. See `testSubject`.
   */
  reduction: Ref;
  /** `instances from a, b.`: instance blocks, or one generator block (see `testGenerator`). */
  instancesFrom?: Ref[];
  /**
   * M21: `instances from <generator> with n = 5, m = 21.` or `instances from std:<name>`:
   * the constants passed to the generator, and the library file it came from.
   */
  generatorConsts?: { name: string; value: number }[];
  /** M21: `std:<name>` when the generator is named by its library file. */
  generatorStd?: string;
  options: TestOption[];
}

/**
 * A generator block (M21): a family of instances, `generator <name> { instances { … } }`.
 * The `#const` lines of its `instances` program are defaults that a test overrides with
 * `instances from <name> with c = v, … .` Its facts are projected onto the instance
 * signature of the problem the test reads, whose sort facts it sees.
 */
export interface Generator extends BlockBase {
  kind: 'generator';
}

/**
 * A synthesis block (M17): a search space of concrete gadgets. The properties
 * and contracts written `on` it are its target; the search finds the
 * smallest fact set that meets them.
 */
export interface Synthesis extends BlockBase {
  kind: 'synthesis';
  problem: Ref;
  ports: Port[];
  /** `inner A..B.`: how many inner elements, named x(1), x(2), … */
  inner: { min: number; max: number };
  /** `use p, q.`: the predicates the search may add facts of. */
  use: Ref[];
  /** `ints A..B.`: the values of `int` arguments. */
  ints: { lo: number; hi: number };
  /** `facts N.`: at most N facts added to the fixed ones. */
  maxFacts: number;
  /** `minimise elements, facts.`: the order of the size measures. */
  order: ('elements' | 'facts')[];
}

/** The defaults of a synthesis block: small, so that no search runs unbounded by accident. */
export const SYNTHESIS_DEFAULTS = {
  inner: { min: 0, max: 2 },
  ints: { lo: 0, hi: 2 },
  maxFacts: 8,
  order: ['elements', 'facts'] as ('elements' | 'facts')[],
};

export type Block =
  | Problem
  | Instance
  | Gadget
  | Contract
  | Property
  | Implement
  | Reduction
  | Test
  | Synthesis
  | Generator;

export type Severity = 'error' | 'warning' | 'info';

/** A diagnostic at a position in a project file. */
export interface ProjectDiagnostic {
  severity: Severity;
  /** Lint code such as `L05`; absent for syntax errors and clingo messages. */
  code?: string;
  message: string;
  file?: string;
  line?: number;
  col?: number;
  endLine?: number;
  endCol?: number;
  /** The block the diagnostic belongs to, when known. */
  block?: string;
  /** Who produced it. */
  source: 'parser' | 'lint' | 'clingo';
}

export interface Project {
  /** The root file first, then included files in load order. */
  files: SourceFile[];
  blocks: Block[];
  byName: Map<string, Block>;
  /** Parse and structure diagnostics (lint adds its own). */
  diagnostics: ProjectDiagnostic[];
}

export function subBlock(block: Block, name: string): SubBlock | undefined {
  return block.subs.find((s) => s.name === name);
}

export function getBlock<K extends BlockKind>(
  project: Project,
  name: string,
  kind: K,
): Extract<Block, { kind: K }> | undefined {
  const b = project.byName.get(name);
  return b && b.kind === kind ? (b as Extract<Block, { kind: K }>) : undefined;
}

/** What a test is on: a reduction, a problem (M14), or nothing known. */
export function testSubject(
  project: Project,
  test: Test,
): { kind: 'reduction'; reduction: Reduction } | { kind: 'problem'; problem: Problem } | undefined {
  const b = project.byName.get(test.reduction.name);
  if (b?.kind === 'reduction') return { kind: 'reduction', reduction: b };
  if (b?.kind === 'problem') return { kind: 'problem', problem: b };
  return undefined;
}

/** True if the problem uses quantified blocks instead of an encoding (spec §7). */
export function isQuantified(problem: Problem): boolean {
  return problem.subs.some((s) => s.name === 'exists' || s.name === 'forall');
}

/** Builds a diagnostic for a span of a source file. */
export function diagAt(
  file: SourceFile,
  start: number,
  end: number,
  severity: Severity,
  message: string,
  extra: { code?: string; block?: string; source?: ProjectDiagnostic['source'] } = {},
): ProjectDiagnostic {
  const a = file.position(start);
  const b = file.position(Math.max(start, end));
  return {
    severity,
    message,
    file: file.name,
    line: a.line,
    col: a.col,
    endLine: b.line,
    endCol: b.col,
    source: extra.source ?? (extra.code ? 'lint' : 'parser'),
    ...(extra.code ? { code: extra.code } : {}),
    ...(extra.block ? { block: extra.block } : {}),
  };
}
