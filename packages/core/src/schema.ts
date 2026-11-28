// Definitions of the language surface that lint uses and that the
// documentation will be generated from (spec §8, "Keeping the documentation
// true"): the sub-blocks of each block kind and the reserved names.

/** How a block is identified for sub-block rules. Gadgets differ by variant. */
export type BlockShape =
  | 'problem'
  | 'instance'
  | 'gadget'
  | 'composite'
  | 'stub'
  | 'contract'
  | 'property'
  | 'reduction'
  | 'test'
  | 'synthesis'
  | 'generator';

export interface SubBlockDef {
  name: string;
  /** Its body is a clingo program (lint checks it; assembly copies it). */
  clingo: boolean;
  /** May appear more than once (`exists` and `forall`, spec §3). */
  repeatable?: boolean;
  /** What the sub-block holds, for the documentation. */
  content: string;
}

const d = (name: string, clingo: boolean, content: string, repeatable = false): SubBlockDef => ({
  name,
  clingo,
  content,
  ...(repeatable ? { repeatable } : {}),
});

const SORTS = d('sorts', false, 'Value sorts, such as `color = {r, g, b}.`');
const INSTANCE = d('instance', false, 'Instance signature, such as `edge(elem, elem).`');
const WITNESS = d('witness', false, 'Witness signature, such as `col(elem, color).`');
const ENCODING = d('encoding', true, 'Any clingo program; no `#show`');
const FRAGMENT = d('fragment', true, 'Encoding used for gadgets; defaults to the encoding');
const EXISTS = d('exists', true, 'Quantified block (spec §7)', true);
const FORALL = d('forall', true, 'Quantified block (spec §7)', true);
const CHECK = d('check', true, 'Final check of a quantified problem (spec §7)');
const REFERENCE = d(
  'reference',
  true,
  'A second, independent decider (M14): plain clingo, may call Lua; tests on the problem compare it with the encoding',
);
const PARAMETER = d(
  'parameter',
  true,
  'The parameter (M16), derived from the instance as `param(N)`; or write `parameter k.` for an instance fact',
);
const OBSERVE = d('observe', true, 'Rules with heads `state/2` or `summary/2`');
const VIEW = d('view', false, 'Drawing declarations');
const PARAMS = d('params', false, 'Integer parameters with defaults, such as `w = 3.`');
const PORTS = d('ports', false, 'Ground terms naming elements; become `port/1` facts');
const FACTS = d('facts', true, 'Clingo, normally ground facts');
const PARTS = d('parts', true, 'Clingo deriving `place/2`, `glue/2`, `expose/2`, `param/3`');
const COMBINE = d('combine', true, 'Clingo over `child/2` atoms');
const LAYOUT = d('layout', true, 'Positions, such as `pos(a, 40, 120).`; never affects semantics');
const ASSUMING = d('assuming', true, 'Integrity constraints over interface atoms');
const SPEC = d('spec', true, 'Clingo whose projected answer sets are the allowed interface states');
const TABLE = d('table', false, 'One interface state per statement');
const RULES = d('rules', true, 'Clingo deriving `place/2`, `glue/2`, `out/1`, `param/3`');
const ACCEPT = d('accept', true, 'Integrity constraints over `child/2` atoms');
const FWD_C = d('forward concrete', true, 'Forward witness map over witness atoms');
const FWD_A = d('forward abstract', true, 'Forward witness map over interface states');
const BWD_C = d('backward concrete', true, 'Backward witness map over witness atoms');
const BWD_A = d('backward abstract', true, 'Backward witness map over interface states');
const FIXED = d('fixed', true, 'Facts every candidate of a synthesis has (M17)');
const INSTANCES = d('instances', true, 'Clingo program; one source instance per answer set');

export const SUB_BLOCKS: Record<BlockShape, SubBlockDef[]> = {
  problem: [
    SORTS,
    INSTANCE,
    WITNESS,
    ENCODING,
    EXISTS,
    FORALL,
    CHECK,
    FRAGMENT,
    REFERENCE,
    PARAMETER,
    OBSERVE,
    VIEW,
  ],
  instance: [FACTS, LAYOUT],
  gadget: [PARAMS, PORTS, FACTS, OBSERVE, LAYOUT],
  composite: [PARAMS, PORTS, PARTS, FACTS, OBSERVE, COMBINE, LAYOUT],
  stub: [PORTS],
  contract: [ASSUMING, SPEC, TABLE],
  property: [ASSUMING],
  reduction: [RULES, ACCEPT, FWD_C, FWD_A, BWD_C, BWD_A],
  test: [INSTANCES],
  synthesis: [PORTS, FIXED],
  generator: [INSTANCES],
};

/** Sub-blocks that must be present, per block shape. */
export const REQUIRED_SUBS: Record<BlockShape, string[]> = {
  problem: ['instance', 'witness'],
  instance: ['facts'],
  gadget: ['ports', 'facts'],
  composite: ['ports', 'parts'],
  stub: ['ports'],
  contract: [],
  property: [],
  reduction: ['rules'],
  test: [],
  synthesis: ['ports'],
  generator: ['instances'],
};

export const CLINGO_SUBS: ReadonlySet<string> = new Set(
  Object.values(SUB_BLOCKS)
    .flat()
    .filter((s) => s.clingo)
    .map((s) => s.name),
);

/** The witness-map sub-blocks of a reduction (spec §6). */
export const WITNESS_MAPS = [
  'forward concrete',
  'forward abstract',
  'backward concrete',
  'backward abstract',
];

export interface ReservedName {
  name: string;
  arity: number;
  /** Sub-blocks that may define it; empty when only the tool generates it. */
  owners: string[];
  meaning: string;
}

/** Reserved predicates (spec §3). Sort names and the `gl_` prefix are reserved too. */
export const RESERVED: ReservedName[] = [
  { name: 'port', arity: 1, owners: [], meaning: 'A port of the gadget; generated from `ports`' },
  {
    name: 'state',
    arity: 2,
    owners: ['observe', 'spec', 'combine'],
    meaning: 'Interface atom: state of a port',
  },
  {
    name: 'summary',
    arity: 2,
    owners: ['observe', 'spec', 'combine'],
    meaning: 'Interface atom: a gadget-wide quantity',
  },
  {
    name: 'child',
    arity: 2,
    owners: [],
    meaning: 'Interface atom of a child, in abstract composition',
  },
  { name: 'place', arity: 2, owners: ['parts', 'rules'], meaning: 'An instance of a gadget' },
  { name: 'glue', arity: 2, owners: ['parts', 'rules'], meaning: 'Two ports are the same element' },
  {
    name: 'expose',
    arity: 2,
    owners: ['parts'],
    meaning: 'A child port is a port of the composite',
  },
  {
    name: 'param',
    arity: 3,
    owners: ['parts', 'rules'],
    meaning: 'A parameter value for an instance',
  },
  { name: 'out', arity: 1, owners: ['rules'], meaning: 'A target fact added by a reduction' },
  {
    name: 'at',
    arity: 2,
    owners: [],
    meaning: 'Names element P of child I, as the term `at(I,P)`',
  },
  { name: 'pos', arity: 3, owners: ['layout'], meaning: 'Canvas position of an element' },
  {
    name: 'wit',
    arity: 1,
    owners: ['forward concrete'],
    meaning: 'A target witness atom that must hold',
  },
  {
    name: 'nowit',
    arity: 1,
    owners: ['forward concrete'],
    meaning: 'A target witness atom that must not hold',
  },
  {
    name: 'st',
    arity: 2,
    owners: ['forward abstract'],
    meaning: 'An interface atom of a placed instance that must hold',
  },
  {
    name: 'nost',
    arity: 2,
    owners: ['forward abstract'],
    meaning: 'An interface atom of a placed instance that must not hold',
  },
  {
    name: 'rep',
    arity: 2,
    owners: [],
    meaning: 'Relates a target element name to its representative',
  },
];

export const RESERVED_PREFIX = 'gl_';

/** The built-in sorts. */
export const BUILTIN_SORTS = ['elem', 'int'] as const;

/** Format versions this build reads. */
export const SUPPORTED_VERSIONS = [1] as const;
