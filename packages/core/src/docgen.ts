// Generated documentation sections (spec §8, "Keeping the documentation
// true"). The sub-block table, reserved names, lint codes, default limits and
// the CLI's JSON schema are written into the help Markdown from the
// definitions here and in core, between markers:
//
//   <!-- generated:lint-codes -->
//   …
//   <!-- /generated -->
//
// `pnpm gen-help` rewrites the regions; a doc test fails when they drift.
// Generated regions must never be edited by hand.
import { NOTES_PROTOCOL } from './notes';
import { assembleGadget } from './assemble';
import { clingoCommand } from './export';
import { LINT_CODES } from './lint';
import { getBlock } from './model';
import { parseProject } from './project';
import { relationRequest } from './relation';
import { DEFAULT_LIMITS, LIMIT_DOCS, type Limits } from './limits';
import { RESERVED, RESERVED_PREFIX, SUB_BLOCKS, type BlockShape } from './schema';
import { statusLabel, type ObjectStatus } from './status';

// ---------------------------------------------------------------------------
// The CLI's JSON output (`gadgetlab check --json`), as a JSON Schema

export type JsonSchema = {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number | boolean)[];
  additionalProperties?: boolean | JsonSchema;
  $schema?: string;
  title?: string;
};

const str = (description?: string): JsonSchema => ({
  type: 'string',
  ...(description ? { description } : {}),
});
const num = (description?: string): JsonSchema => ({
  type: 'number',
  ...(description ? { description } : {}),
});
const arr = (items: JsonSchema, description?: string): JsonSchema => ({
  type: 'array',
  items,
  ...(description ? { description } : {}),
});
const obj = (
  properties: Record<string, JsonSchema>,
  required: string[],
  description?: string,
): JsonSchema => ({
  type: 'object',
  properties,
  required,
  ...(description ? { description } : {}),
});

/** Every object status, in the order of spec §2 and then the report statuses. */
export const OBJECT_STATUSES: ObjectStatus[] = [
  'verified',
  'verified-assuming-stubs',
  'refuted',
  'tested',
  'stale',
  'unknown',
  'ok',
  'error',
  'blocked',
  'not-checked',
];

const counterexample = obj(
  {
    binding: arr(obj({ variable: str(), value: str() }, ['variable', 'value'])),
    queries: arr(
      obj(
        {
          query: str('The ground query'),
          value: { type: 'boolean' },
          via: { type: 'string', enum: ['table', 'solver'] },
          witness: arr(str()),
        },
        ['query', 'value', 'via'],
      ),
    ),
  },
  ['binding', 'queries'],
  'The falsifying binding of the outermost forall variables, and every query under it',
);

const RELATION_SCHEMA: JsonSchema = obj(
  {
    ports: arr(str()),
    columns: arr(
      obj({ kind: { type: 'string', enum: ['state', 'summary'] }, key: str() }, ['kind', 'key']),
    ),
    rows: arr(arr(str()), 'Each interface state as its atoms, in term order'),
    table: arr(arr(arr(str())), 'The same states, one cell (list of values) per column'),
  },
  ['ports', 'columns', 'rows', 'table'],
);

export const CLI_JSON_SCHEMA: JsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'gadgetlab check --json',
  ...obj(
    {
      gadgetlab: str('Version of the tool'),
      format: num('Project format version'),
      clingo: str('Version of the bundled clingo'),
      clingoWasm: str('Version of clingo-wasm'),
      files: arr(str(), 'The root file first, then included files in load order'),
      ok: { type: 'boolean', description: 'False on any error diagnostic or failing check' },
      diagnostics: arr(
        obj(
          {
            severity: { type: 'string', enum: ['error', 'warning', 'info'] },
            code: str('Lint code, such as L05'),
            message: str(),
            file: str(),
            line: num('1-based'),
            col: num('1-based, in UTF-16 code units'),
            endLine: num(),
            endCol: num(),
            block: str('The block it belongs to'),
            source: { type: 'string', enum: ['parser', 'lint', 'clingo'] },
          },
          ['severity', 'message', 'source'],
        ),
      ),
      objects: arr(
        obj(
          {
            name: str(),
            kind: {
              type: 'string',
              enum: [
                'gadget',
                'composite',
                'stub',
                'contract',
                'property',
                'implement',
                'reduction',
                'test',
                'instance',
              ],
            },
            status: { type: 'string', enum: OBJECT_STATUSES },
            message: str(),
            timeMs: num(),
            fingerprint: str('sha256:<hex> of everything the result depends on'),
            relation: {
              ...RELATION_SCHEMA,
              description:
                'Gadgets: the relation. Composites: the one that stands for them as a child (abstract, or concrete in mode concrete). Stubs: their exact contract',
            },
            sides: obj(
              { abstract: RELATION_SCHEMA, concrete: RELATION_SCHEMA },
              [],
              'Composites: the relation of each side that was computed',
            ),
            refinement: obj(
              { onlyAbstract: arr(arr(str())), onlyConcrete: arr(arr(str())) },
              ['onlyAbstract', 'onlyConcrete'],
              'Composites in mode both: the rows that differ between the sides',
            ),
            bindings: arr(
              obj(
                {
                  params: { type: 'object', additionalProperties: { type: 'number' } },
                  side: {
                    type: 'string',
                    enum: ['abstract', 'concrete', 'contract'],
                    description: 'Composites and stubs: the side this result is about',
                  },
                  status: { type: 'string', enum: OBJECT_STATUSES },
                  message: str(),
                  counterexample,
                  stats: obj(
                    {
                      queries: num(),
                      lookups: num(),
                      solverCalls: num(),
                      tableRows: num(),
                    },
                    ['queries', 'lookups', 'solverCalls'],
                  ),
                  timeMs: num(),
                },
                ['params', 'status', 'stats', 'timeMs'],
              ),
              'Properties: one entry per parameter binding (and per side, for composites in mode both)',
            ),
            contract: obj(
              {
                mode: { type: 'string', enum: ['exact', 'sound', 'complete'] },
                realised: num('Rows of R'),
                allowed: num('Rows of S'),
                diff: obj({ notAllowed: arr(arr(str())), notRealisable: arr(arr(str())) }, [
                  'notAllowed',
                  'notRealisable',
                ]),
              },
              ['mode'],
              'Contracts and implement statements: the mode and the rows that differ',
            ),
            test: obj(
              {
                options: obj(
                  {
                    limit: num(),
                    sample: obj({ n: num(), seed: num() }, ['n', 'seed']),
                    timeoutMs: num(),
                    expect: {
                      type: 'string',
                      enum: ['equivalent', 'yes_to_yes', 'no_to_no'],
                      description: 'The direction of the decision check; `yes_to_yes` with `pls`',
                    },
                    parsimonious: { type: 'boolean', description: '`expect parsimonious` given' },
                    levin: { type: 'boolean', description: '`expect levin` given' },
                    pls: { type: 'boolean', description: '`expect pls` given' },
                    mode: { type: 'string', enum: ['concrete', 'abstract', 'both'] },
                    witnesses: {
                      type: ['number', 'string'],
                      description: 'Witnesses per yes-instance and map block, or the string `all`',
                    },
                    seed: num('Seed of the witness draws'),
                  },
                  [
                    'limit',
                    'timeoutMs',
                    'expect',
                    'parsimonious',
                    'levin',
                    'pls',
                    'mode',
                    'witnesses',
                    'seed',
                  ],
                  'The options, with defaults filled in',
                ),
                summary: obj(
                  {
                    instances: num('Source instances in the family'),
                    decided: num('Instances decided on both sides: the n of Tested (n instances)'),
                    source: obj({ yes: num(), no: num() }, ['yes', 'no']),
                    target: obj({ yes: num(), no: num() }, ['yes', 'no']),
                    failures: num('Failing instances'),
                    timeouts: num(),
                    errors: num(),
                    kinds: {
                      type: 'object',
                      additionalProperties: { type: 'number' },
                      description: 'Failures by kind',
                    },
                    maps: {
                      type: 'object',
                      additionalProperties: obj({ checked: num(), failed: num() }, [
                        'checked',
                        'failed',
                      ]),
                      description: 'Witness-map checks by block name',
                    },
                    depends: arr(
                      obj(
                        {
                          text: str('The `depends` statement'),
                          groups: num('Groups of instances that agree on its source predicates'),
                          compared: num('Groups with two or more instances: those that test it'),
                          failed: num('Instances whose image differs from their group'),
                        },
                        ['text', 'groups', 'compared', 'failed'],
                      ),
                      'Per `depends` statement of the reduction; absent when it has none',
                    ),
                    levels: arr({ type: 'string', enum: ['concrete', 'abstract'] }),
                    complete: {
                      type: 'boolean',
                      description: 'True if these are all the instances the generator has',
                    },
                    subject: {
                      type: 'string',
                      enum: ['problem'],
                      description:
                        'A test on a problem: source counts the answers of the encoding, target those of the reference',
                    },
                    warnings: arr(
                      str(),
                      'A test on a problem: the sanity checks that found something; a test on a reduction: the FPT growth warning (warnings, not failures)',
                    ),
                    claims: arr(
                      obj(
                        {
                          text: str('The claim, such as `size elements <= k*k + k`'),
                          checked: num('Instances on which it was checked'),
                          failed: num('Instances above the bound'),
                        },
                        ['text', 'checked', 'failed'],
                      ),
                      'Per claim of the reduction (M16); absent when it has none',
                    ),
                    growth: obj(
                      {
                        byK: arr(
                          obj({ k: num(), exponent: num(), instances: num() }, [
                            'k',
                            'exponent',
                            'instances',
                          ]),
                          'Per value of the source parameter with three or more source sizes: the fitted exponent of the image size (elements) in the source size (elements)',
                        ),
                        warn: {
                          type: 'boolean',
                          description: 'True if the exponent grows with k (the FPT warning)',
                        },
                      },
                      ['byK', 'warn'],
                      'When the source problem declares a parameter (M16)',
                    ),
                    renamed: obj(
                      {
                        dropped: num('Instances left out as renamings of earlier ones'),
                        exact: {
                          type: 'boolean',
                          description:
                            'False if some key was the refined colouring, not the exact form',
                        },
                      },
                      ['dropped', 'exact'],
                      'M21, `up to renaming.`',
                    ),
                    balance: obj(
                      {
                        yes: num('Yes-instances kept'),
                        no: num('No-instances kept'),
                        dropped: num('Instances dropped to balance, undecided ones included'),
                      },
                      ['yes', 'no', 'dropped'],
                      'M21, `balance.`',
                    ),
                  },
                  [
                    'instances',
                    'decided',
                    'source',
                    'target',
                    'failures',
                    'timeouts',
                    'errors',
                    'kinds',
                    'maps',
                    'levels',
                    'complete',
                  ],
                ),
                rows: arr(
                  obj(
                    {
                      index: num('Position in the family, from 0'),
                      name: str('The instance block, with `instances from`'),
                      facts: arr(str(), 'The source instance'),
                      source: { type: 'string', enum: ['yes', 'no', 'unknown'] },
                      concrete: { type: 'string', enum: ['yes', 'no', 'unknown'] },
                      abstract: { type: 'string', enum: ['yes', 'no', 'unknown'] },
                      reference: {
                        type: 'string',
                        enum: ['yes', 'no', 'unknown'],
                        description: "A test on a problem: the reference's answer",
                      },
                      sourceSize: obj({ elements: num(), facts: num() }, ['elements', 'facts']),
                      targetSize: obj({ elements: num(), facts: num() }, ['elements', 'facts']),
                      counts: obj(
                        { source: num(), target: num() },
                        [],
                        'With `expect parsimonious`: the numbers of solutions on each side',
                      ),
                      parameter: obj(
                        { source: num(), target: num() },
                        [],
                        'M16: the parameters of the source and of the image, when declared',
                      ),
                      outcome: { type: 'string', enum: ['pass', 'fail', 'unknown', 'error'] },
                      failures: arr(
                        obj(
                          {
                            kind: {
                              type: 'string',
                              enum: [
                                'yes-to-no',
                                'no-to-yes',
                                'abstract-concrete',
                                'forward-not-extendable',
                                'backward-not-solution',
                                'forward-not-solution',
                                'count-mismatch',
                                'no-solution',
                                'dependency',
                                'reference-mismatch',
                                'parameter-bound',
                                'size-bound',
                                'error',
                              ],
                            },
                            level: { type: 'string', enum: ['concrete', 'abstract'] },
                            message: str(),
                            input: arr(
                              str(),
                              'Witness maps: the witness the map was applied to; dependency: the image atoms only in the first instance of the group',
                            ),
                            derived: arr(
                              str(),
                              'Witness maps: the atoms the map derived; dependency: the image atoms only in this instance',
                            ),
                          },
                          ['kind', 'message'],
                        ),
                      ),
                      mapChecks: num(),
                      note: str(),
                      overBudget: {
                        type: 'boolean',
                        description:
                          'Unknown because a quantified decision ran out of solver calls',
                      },
                      timeMs: num(),
                    },
                    ['index', 'facts', 'source', 'sourceSize', 'outcome', 'failures', 'timeMs'],
                  ),
                  'Every instance that did not pass',
                ),
                coverage: obj(
                  {
                    rules: arr(
                      obj(
                        {
                          block: str('`rules`, or a witness-map block such as `forward concrete`'),
                          runs: num('Times the block ran: instances, or witnesses for a map'),
                          rules: arr(
                            obj(
                              {
                                k: num("The rule's number in the block, from 1"),
                                line: num('Its line in the project file'),
                                text: str('Its text, on one line'),
                                fired: num('Runs on which it derived something; 0: never'),
                              },
                              ['k', 'line', 'text', 'fired'],
                            ),
                            'Every rule with a body',
                          ),
                        },
                        ['block', 'runs', 'rules'],
                      ),
                    ),
                    rows: arr(
                      obj(
                        {
                          gadget: str(),
                          params: { type: 'object', additionalProperties: { type: 'number' } },
                          rows: num('Rows of the relation that stood in for the placed gadget'),
                          used: num('Rows that some solution of some image took'),
                          unused: arr(arr(str()), 'The rows no image took, as atoms'),
                        },
                        ['gadget', 'rows', 'used', 'unused'],
                      ),
                      'Per placed gadget (abstract level only)',
                    ),
                    rowsNote: str('Why rows were not covered: the abstract level did not run'),
                  },
                  ['rules'],
                  'M20, tests on a reduction: which rules fired and which relation rows were used',
                ),
              },
              ['options', 'summary', 'rows'],
              'Tests: the options, the summary, and the instances that did not pass',
            ),
            known: obj(
              {
                expected: obj(
                  { answer: { type: 'string', enum: ['yes', 'no'] }, count: num() },
                  [],
                ),
                answer: { type: 'string', enum: ['yes', 'no', 'unknown', 'error'] },
                count: num('The number of solutions, when a count was expected'),
                witness: arr(str(), 'One solution of a yes-instance of a plain problem'),
              },
              ['expected', 'answer'],
              'Instances with `expect` statements: what was expected and what the encoding gave',
            ),
          },
          ['name', 'kind', 'status'],
        ),
      ),
    },
    ['gadgetlab', 'format', 'clingo', 'clingoWasm', 'files', 'ok', 'diagnostics', 'objects'],
  ),
};

/** Validates a value against the subset of JSON Schema used here; returns the errors. */
export function validateJson(schema: JsonSchema, value: unknown, path = '$'): string[] {
  const errors: string[] = [];
  const t = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  const types = schema.type === undefined ? [] : [schema.type].flat();
  if (types.length && !types.includes(t)) return [`${path}: expected ${types.join('|')}, got ${t}`];
  if (schema.enum && !schema.enum.includes(value as string))
    errors.push(`${path}: ${String(value)} is not one of ${schema.enum.join(', ')}`);
  if (t === 'object') {
    const o = value as Record<string, unknown>;
    for (const r of schema.required ?? []) if (!(r in o)) errors.push(`${path}: missing \`${r}\``);
    for (const [k, v] of Object.entries(o)) {
      const sub = schema.properties?.[k];
      if (sub) errors.push(...validateJson(sub, v, `${path}.${k}`));
      else if (typeof schema.additionalProperties === 'object')
        errors.push(...validateJson(schema.additionalProperties, v, `${path}.${k}`));
      else if (schema.properties && schema.additionalProperties !== true)
        errors.push(`${path}: unexpected property \`${k}\``);
    }
  }
  if (t === 'array' && schema.items)
    (value as unknown[]).forEach((v, k) =>
      errors.push(...validateJson(schema.items!, v, `${path}[${k}]`)),
    );
  return errors;
}

// ---------------------------------------------------------------------------
// The generated sections

const SHAPE_TITLES: Record<BlockShape, string> = {
  problem: '`problem`',
  instance: '`instance`',
  gadget: '`gadget` (concrete)',
  composite: '`gadget … composite`',
  stub: '`gadget … stub`',
  contract: '`contract`',
  property: '`property`',
  reduction: '`reduction`',
  test: '`test`',
  synthesis: '`synthesis`',
  generator: '`generator`',
};

function table(head: string[], rows: string[][]): string {
  const esc = (c: string) => c.replace(/\|/g, '\\|');
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`),
  ].join('\n');
}

function fmt(n: number): string {
  return n.toLocaleString('en-GB');
}

/** Inputs of generated sections that come from outside core: the worked example's text. */
export interface DocContext {
  example?: string;
}

/** The assembled relation program of `or2` in the worked example, with its clingo command. */
function assembledOr2(ctx: DocContext): string {
  if (!ctx.example) throw new Error('the `assembled-or2` section needs the worked example');
  const p = parseProject(ctx.example, 'sat3_to_col3.gdg');
  const g = getBlock(p, 'or2', 'gadget');
  if (!g) throw new Error('the worked example has no gadget `or2`');
  const program = assembleGadget(p, g);
  const command = clingoCommand('or2.lp', {
    label: 'relation',
    program,
    request: relationRequest(program),
    outcome: { kind: 'none', status: 'unknown' },
  });
  const text = program.text
    .split('\n')
    .map((l) => l.replace(/^ {4}/, '').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return `\`\`\`clingo\n% ${command}\n${text}\n\`\`\``;
}

export const GENERATED: Record<string, (ctx: DocContext) => string> = {
  'assembled-or2': assembledOr2,
  'worked-example': (ctx) => {
    if (!ctx.example) throw new Error('the `worked-example` section needs the worked example');
    return '```gdg\n' + ctx.example.trim() + '\n```';
  },
  'sub-blocks': () =>
    table(
      ['Block', 'Sub-block', 'Body', 'Content'],
      (Object.keys(SUB_BLOCKS) as BlockShape[]).flatMap((shape) =>
        SUB_BLOCKS[shape].map((s, k) => [
          k === 0 ? SHAPE_TITLES[shape] : '',
          `\`${s.name}\`${s.repeatable ? ' (repeatable)' : ''}`,
          s.clingo ? 'clingo' : 'declarations',
          s.content,
        ]),
      ),
    ),
  'reserved-names': () =>
    table(
      ['Name', 'Meaning', 'May be defined in'],
      [
        ...RESERVED.map((r) => [
          `\`${r.name}/${r.arity}\``,
          r.meaning,
          r.owners.length
            ? r.owners.map((o) => `\`${o}\``).join(', ')
            : 'nowhere: the tool generates it',
        ]),
        [
          'every sort name',
          'One fact per value, injected into every program of the problem',
          'nowhere: the tool generates it',
        ],
        [`\`${RESERVED_PREFIX}*\``, 'Atoms generated by the tool', 'nowhere'],
        [
          '`self`',
          'The instance name of the own facts of a composite, and of the `out` facts of a reduction',
          'not as an instance name',
        ],
      ],
    ),
  'lint-codes': () =>
    table(
      ['Code', 'Rule', 'Severity'],
      LINT_CODES.map((c) => [
        `[${c.code}](#${c.code.toLowerCase()})`,
        c.rule,
        c.severity === 'error' ? 'Error' : 'Warning',
      ]),
    ),
  limits: () =>
    table(
      ['Limit', 'Default', 'When reached'],
      (Object.keys(LIMIT_DOCS) as (keyof Limits)[]).map((k) => {
        const d = LIMIT_DOCS[k];
        const v = DEFAULT_LIMITS[k];
        const shown = d.unit === 'ms' ? `${fmt(v / 1000)} s` : `${fmt(v)} ${d.unit}`;
        return [d.label, shown, d.onReach];
      }),
    ),
  statuses: () =>
    table(
      ['Status', 'JSON', 'Meaning'],
      OBJECT_STATUSES.map((s) => [statusLabel(s), `\`${s}\``, STATUS_MEANINGS[s]]),
    ),
  'cli-json-schema': () => '```json\n' + JSON.stringify(CLI_JSON_SCHEMA, null, 2) + '\n```',
  'notes-protocol': () => '```text\n' + NOTES_PROTOCOL + '\n```',
};

const STATUS_MEANINGS: Record<ObjectStatus, string> = {
  verified:
    'Holds for this finite object, by exhaustive search, relative to the encoding and the solver',
  'verified-assuming-stubs':
    'As Verified, but the contracts of some stubs were taken on trust: they are unimplemented, or their `implement` check is not Verified',
  refuted: 'A counterexample was found and is shown',
  tested: 'No counterexample among the instances tried; evidence, not proof',
  stale: 'An input changed since the last run: the fingerprint no longer matches',
  unknown: 'A timeout or resource limit was reached',
  ok: 'A relation was computed: a gadget’s, a stub’s, or a composite’s that is not refined (mode abstract or concrete, or unimplemented stubs); also the exact contract that defines a stub',
  error: 'Clingo or the evaluator reported an error',
  blocked: 'Not run, because of errors in the object or in what it depends on',
  'not-checked': 'A test that was left out (`--no-tests`), or an object that has no check',
};

const REGION = /<!-- generated:([a-z0-9-]+) -->\n[\s\S]*?<!-- \/generated -->/g;

/** Rewrites every generated region of a Markdown text. Unknown region ids throw. */
export function regenerate(markdown: string, ctx: DocContext = {}): string {
  return markdown.replace(REGION, (_m, id: string) => {
    const gen = GENERATED[id];
    if (!gen) throw new Error(`unknown generated section \`${id}\``);
    return `<!-- generated:${id} -->\n<!-- Generated by \`pnpm gen-help\` from core. Do not edit. -->\n${gen(ctx)}\n<!-- /generated -->`;
  });
}

/** The ids of generated regions in a Markdown text. */
export function generatedRegions(markdown: string): string[] {
  return [...markdown.matchAll(REGION)].map((m) => m[1]!);
}
