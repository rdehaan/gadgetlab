// The problem wizard (M14): `scaffoldProblem` writes a complete problem block
// for a shape and a kind of witness, with an encoding skeleton whose missing
// constraints are `% TODO` lines, observe rules for the witness, a view, a
// reference to fill in, two known-answer stubs and a test on the problem with
// a small generator. The output parses and passes lint, and its test runs;
// the TODO lines are the user's part. The app's New problem dialog and the
// CLI's `gadgetlab new problem` both call it.

/** The shapes the wizard offers. */
export const SCAFFOLD_SHAPES = ['graph', 'digraph', 'cnf', 'numbers', 'sets', 'schedule'] as const;
export type ScaffoldShape = (typeof SCAFFOLD_SHAPES)[number];

/** The kinds of witness the wizard offers. */
export const SCAFFOLD_WITNESSES = ['subset', 'colouring', 'assignment', 'order'] as const;
export type ScaffoldWitness = (typeof SCAFFOLD_WITNESSES)[number];

/** A role of a predicate in a shape, with its default name and its arguments. */
interface Role {
  role: string;
  name: string;
  /** Argument sorts; `elem`, `int` or a sort of the shape. */
  args: string[];
  /** What it is, for the dialog. */
  doc: string;
}

interface ShapeDef {
  label: string;
  roles: Role[];
  /** The role whose elements the witness ranges over. */
  main: string;
  sorts?: string[];
  /** View lines, with role names in braces. */
  view: string[];
  /** Generator lines, with role names in braces. */
  generator: string[];
  /** Options of the generated test. */
  options: string[];
  /** A small yes-instance and a candidate no-instance, with role names in braces. */
  examples: [string, string];
}

const SHAPES: Record<ScaffoldShape, ShapeDef> = {
  graph: {
    label: 'Graph',
    roles: [
      { role: 'node', name: 'node', args: ['elem'], doc: 'a vertex' },
      { role: 'edge', name: 'edge', args: ['elem', 'elem'], doc: 'an undirected edge' },
    ],
    main: 'node',
    view: ['vertex {node}(X) shape circle.', 'link   {edge}(X,Y) undirected.'],
    generator: ['{node}(n(1..4)).', '{ {edge}(n(X),n(Y)) } :- X = 1..4, Y = 1..4, X < Y.'],
    options: ['limit 0.'],
    examples: [
      '{node}(a;b). {edge}(a,b).',
      '{node}(a;b;c;d). {edge}(a,b). {edge}(a,c). {edge}(a,d). {edge}(b,c). {edge}(b,d). {edge}(c,d).',
    ],
  },
  digraph: {
    label: 'Directed graph',
    roles: [
      { role: 'node', name: 'node', args: ['elem'], doc: 'a vertex' },
      { role: 'arc', name: 'arc', args: ['elem', 'elem'], doc: 'a directed arc' },
    ],
    main: 'node',
    view: ['vertex {node}(X) shape circle.', 'link   {arc}(X,Y) directed.'],
    generator: ['{node}(n(1..3)).', '{ {arc}(n(X),n(Y)) } :- X = 1..3, Y = 1..3, X != Y.'],
    options: ['limit 0.'],
    examples: [
      '{node}(a;b). {arc}(a,b).',
      '{node}(a;b;c). {arc}(a,b). {arc}(b,c). {arc}(c,a). {arc}(b,a). {arc}(c,b). {arc}(a,c).',
    ],
  },
  cnf: {
    label: 'CNF formula',
    roles: [
      { role: 'var', name: 'var', args: ['elem'], doc: 'a variable' },
      { role: 'clause', name: 'clause', args: ['elem'], doc: 'a clause' },
      {
        role: 'lit',
        name: 'lit',
        args: ['elem', 'int', 'elem', 'sign'],
        doc: 'literal I of clause C is variable X with sign S: lit(C,I,X,S)',
      },
    ],
    main: 'var',
    sorts: ['sign = {pos, neg}.'],
    view: [
      'vertex {var}(X) shape circle.',
      'vertex {clause}(X) shape square.',
      'link   {lit}(C,I,X,S) from C to X label (I,S).',
    ],
    generator: [
      '{var}(x(1..2)). {clause}(c(1..3)).',
      '1 { {lit}(C,I,X,S) : {var}(X), sign(S) } 1 :- {clause}(C), I = 1..2.',
    ],
    options: ['sample 200 seed 1.'],
    examples: [
      '{var}(x). {clause}(c). {lit}(c,1,x,pos).',
      '{var}(x). {clause}(c(1..2)). {lit}(c(1),1,x,pos). {lit}(c(2),1,x,neg).',
    ],
  },
  numbers: {
    label: 'Numbers',
    roles: [
      { role: 'item', name: 'item', args: ['elem'], doc: 'a number in the list' },
      { role: 'size', name: 'size', args: ['elem', 'int'], doc: 'the value of an item' },
      { role: 'target', name: 'target', args: ['int'], doc: 'a target value' },
    ],
    main: 'item',
    view: ['vertex {item}(X) shape circle.', 'attr   {size}(X,W) label W.'],
    generator: [
      '{item}(i(1..3)).',
      '1 { {size}(I,W) : W = 1..4 } 1 :- {item}(I).',
      '1 { {target}(T) : T = 1..6 } 1.',
    ],
    options: ['limit 0.'],
    examples: [
      '{item}(a;b). {size}(a,1). {size}(b,2). {target}(3).',
      '{item}(a;b). {size}(a,2). {size}(b,2). {target}(3).',
    ],
  },
  sets: {
    label: 'Set system',
    roles: [
      { role: 'element', name: 'element', args: ['elem'], doc: 'an element of the universe' },
      { role: 'set', name: 'set', args: ['elem'], doc: 'a set of the system' },
      { role: 'member', name: 'member', args: ['elem', 'elem'], doc: 'member(S,E): E is in S' },
    ],
    main: 'set',
    view: [
      'vertex {element}(X) shape circle.',
      'vertex {set}(X) shape square.',
      'link   {member}(S,E) from S to E.',
    ],
    generator: [
      '{element}(e(1..3)). {set}(s(1..3)).',
      '{ {member}(S,E) } :- {set}(S), {element}(E).',
    ],
    options: ['limit 0.'],
    examples: [
      '{element}(a;b). {set}(s). {member}(s,a). {member}(s,b).',
      '{element}(a;b). {set}(s;t). {member}(s,a). {member}(t,a).',
    ],
  },
  schedule: {
    label: 'Schedule',
    roles: [
      { role: 'job', name: 'job', args: ['elem'], doc: 'a job' },
      { role: 'dur', name: 'dur', args: ['elem', 'int'], doc: 'the duration of a job' },
      { role: 'prec', name: 'prec', args: ['elem', 'elem'], doc: 'prec(A,B): A before B' },
      { role: 'deadline', name: 'deadline', args: ['int'], doc: 'the time all jobs must end by' },
    ],
    main: 'job',
    view: [
      'vertex {job}(X) shape square.',
      'link   {prec}(X,Y) directed.',
      'attr   {dur}(X,D) label "d=" D.',
    ],
    generator: [
      '{job}(j(1..3)).',
      '1 { {dur}(J,D) : D = 1..2 } 1 :- {job}(J).',
      '{ {prec}(j(X),j(Y)) } :- X = 1..3, Y = 1..3, X < Y.',
      '1 { {deadline}(T) : T = 2..4 } 1.',
    ],
    options: ['sample 200 seed 1.'],
    examples: [
      '{job}(a). {dur}(a,1). {deadline}(2).',
      '{job}(a;b). {dur}(a,2). {dur}(b,2). {prec}(a,b). {deadline}(3).',
    ],
  },
};

interface WitnessDef {
  label: string;
  /** Default name of the witness predicate. */
  name: string;
  sorts?: string[];
  /** The witness declaration, with `{w}` for its name. */
  decl: string;
  /** The guess, with `{w}` and `{main}`. */
  guess: string[];
  observe: string[];
  view: string[];
}

const WITNESSES: Record<ScaffoldWitness, WitnessDef> = {
  subset: {
    label: 'A subset',
    name: 'in',
    decl: '{w}(elem).',
    guess: ['{ {w}(X) } :- {main}(X).'],
    observe: [
      'state(P,in)  :- port(P), {w}(P).',
      'state(P,out) :- port(P), {main}(P), not {w}(P).',
    ],
    view: ['paint  {w}(X) ring.'],
  },
  colouring: {
    label: 'A colouring',
    name: 'col',
    sorts: ['color = {c1, c2, c3}.'],
    decl: '{w}(elem, color).',
    guess: ['1 { {w}(X,C) : color(C) } 1 :- {main}(X).'],
    observe: ['state(P,C) :- port(P), {w}(P,C).'],
    view: ['paint  {w}(X,C) fill C palette { c1: red. c2: green. c3: blue. }.'],
  },
  assignment: {
    label: 'A truth assignment',
    name: 'true',
    decl: '{w}(elem).',
    guess: ['{ {w}(X) } :- {main}(X).'],
    observe: ['state(P,tt) :- port(P), {w}(P).', 'state(P,ff) :- port(P), {main}(P), not {w}(P).'],
    view: ['paint  {w}(X) ring.'],
  },
  order: {
    label: 'An order',
    name: 'rank',
    decl: '{w}(elem, int).',
    guess: [
      '1 { {w}(X,R) : R = 1..N } 1 :- {main}(X), N = #count { Y : {main}(Y) }.',
      ':- {w}(X,R), {w}(Y,R), X != Y.',
    ],
    observe: ['state(P,R) :- port(P), {w}(P,R).'],
    view: ['attr   {w}(X,R) label "#" R.'],
  },
};

export interface ScaffoldOptions {
  /** The problem's name, also the prefix of the generated instances and test. */
  name: string;
  shape: ScaffoldShape;
  witness: ScaffoldWitness;
  /** Predicate names by role (see `scaffoldRoles`), and `witness` for the witness predicate. */
  names?: Record<string, string>;
  /** Start with the version line, for a new file. */
  header?: boolean;
}

/** The roles of a shape, with default names and what each is, for the dialog. */
export function scaffoldRoles(shape: ScaffoldShape): { role: string; name: string; doc: string }[] {
  return SHAPES[shape].roles.map(({ role, name, doc, args }) => ({
    role,
    name,
    doc: `${doc}: ${name}(${args.join(', ')})`,
  }));
}

/** The labels of shapes and witnesses, for the dialog. */
export function scaffoldLabels(): {
  shapes: { id: ScaffoldShape; label: string }[];
  witnesses: { id: ScaffoldWitness; label: string; name: string }[];
} {
  return {
    shapes: SCAFFOLD_SHAPES.map((id) => ({ id, label: SHAPES[id].label })),
    witnesses: SCAFFOLD_WITNESSES.map((id) => ({
      id,
      label: WITNESSES[id].label,
      name: WITNESSES[id].name,
    })),
  };
}

const NAME = /^[a-z][A-Za-z0-9_]*$/;

/** Why the options cannot be scaffolded, or undefined. */
export function scaffoldError(opts: ScaffoldOptions): string | undefined {
  if (!NAME.test(opts.name))
    return `\`${opts.name}\` is not a block name: names match [a-z][A-Za-z0-9_]*`;
  if (!SHAPES[opts.shape]) return `unknown shape \`${opts.shape}\``;
  if (!WITNESSES[opts.witness]) return `unknown witness \`${opts.witness}\``;
  const names = resolvedNames(opts);
  const used = new Map<string, string>();
  for (const [role, n] of Object.entries(names)) {
    if (!NAME.test(n)) return `\`${n}\` is not a predicate name`;
    if (
      /^(port|state|summary|child|place|glue|expose|param|out|at|wit|nowit|st|nost|rep|sign|color|instance)$/.test(
        n,
      ) ||
      n.startsWith('gl_')
    )
      return `\`${n}\` is a reserved name`;
    if (used.has(n)) return `\`${n}\` names both ${used.get(n)} and ${role}`;
    used.set(n, role);
  }
  return undefined;
}

function resolvedNames(opts: ScaffoldOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of SHAPES[opts.shape].roles) out[r.role] = opts.names?.[r.role]?.trim() || r.name;
  out.witness = opts.names?.witness?.trim() || WITNESSES[opts.witness].name;
  return out;
}

/**
 * The text of a new problem: the problem block, two known-answer stubs and a
 * test on the problem. Throws on options that `scaffoldError`
 * rejects.
 */
export function scaffoldProblem(opts: ScaffoldOptions): string {
  const problem = scaffoldError(opts);
  if (problem) throw new Error(problem);
  const shape = SHAPES[opts.shape];
  const wit = WITNESSES[opts.witness];
  const names = resolvedNames(opts);
  const fill = (s: string) =>
    s.replace(/\{(\w+)\}/g, (m, k: string) =>
      k === 'w' ? names.witness! : k === 'main' ? names[shape.main]! : (names[k] ?? m),
    );
  const sorts = [...(shape.sorts ?? []), ...(wit.sorts ?? [])];
  const instance = shape.roles.map((r) => `${names[r.role]}(${r.args.join(', ')}).`).join(' ');
  const indent = (lines: string[], n = 4) => lines.map((l) => ' '.repeat(n) + l).join('\n');
  const n = opts.name;
  const lines = [
    ...(opts.header ? ['gadgetlab 1', ''] : []),
    `problem ${n} {`,
    ...(sorts.length ? [`  sorts    { ${sorts.join(' ')} }`] : []),
    `  instance { ${instance} }`,
    `  witness  { ${fill(wit.decl)} }`,
    '  encoding {',
    indent(wit.guess.map(fill)),
    '    % TODO: the constraints a solution must satisfy, as integrity constraints',
    '    % TODO: for example  :- <a forbidden combination of instance and witness atoms>.',
    '  }',
    '  reference {',
    '    % TODO: a second, independent decider: a brute force you can trust by reading it,',
    '    % TODO: in plain clingo or as a Lua function called from one rule',
    indent(wit.guess.map(fill)),
    '  }',
    '  observe {',
    indent(wit.observe.map(fill)),
    '  }',
    '  view {',
    indent([...shape.view, ...wit.view].map(fill)),
    '  }',
    '}',
    '',
    `instance ${n}_yes : ${n} {`,
    `  facts { ${fill(shape.examples[0])} }`,
    '  expect yes.                          % TODO: check the answer by hand',
    '}',
    '',
    `instance ${n}_no : ${n} {`,
    `  facts { ${fill(shape.examples[1])} }`,
    '  expect no.                           % TODO: Refuted until the encoding has its constraints',
    '}',
    '',
    `test ${n}_encoding on ${n} {`,
    '  instances {',
    indent(shape.generator.map(fill)),
    '  }',
    ...shape.options.map((o) => `  ${o}`),
    '}',
    '',
  ];
  return lines.join('\n');
}
