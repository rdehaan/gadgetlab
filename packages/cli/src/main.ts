// The GadgetLab command-line checker (spec §9):
//   gadgetlab check <project.gdg> [--only <name>] [--json] [--no-tests]
//   gadgetlab export <project.gdg> <name> [--out <dir>]
//   gadgetlab decide <project.gdg> [<instance> ...] [--json] [--calls <n>]
//   gadgetlab new problem <name> --shape <shape> --witness <witness> [--pred <role>=<name> ...]
//   gadgetlab synth <project.gdg> [<synthesis> ...] [--json]
//   gadgetlab tex <project.gdg> [<name> ...] [--out <dir>] [--no-tests]
//   gadgetlab explain <project.gdg> <gadget> (--row "<atoms>" | --query "sat(…)") [--assuming <block>] [--json]
//   gadgetlab shrink <project.gdg> <test> [--instance <n>] [--any] [--json]
//   gadgetlab notes <project.gdg> [--json] [--prompt] [--stamp] [--round <text>] [--author ai|human] [--check] [--no-tests]
//   gadgetlab take <project.gdg> [--from <file|dir>] [--force] [--json]
//   gadgetlab init [<dir>] [--force]
// Exit codes: 0 when every check passes, 1 on any error, Unknown or Refuted
// result, 2 on a usage error or an unreadable project file. `decide` exits
// with 0 when every instance is decided, yes or no.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  checkProject,
  decideInstance,
  exportCheck,
  isQuantified,
  lint,
  moveCaption,
  FORMAT_VERSION,
  loadProject,
  relationTable,
  failureLabel,
  statusLabel,
  statusText,
  VERSION,
  type CheckReport,
  type Instance,
  type InstanceDecision,
  type ObjectReport,
  type Project,
  type ProjectDiagnostic,
  type ResultCache,
  isStdInclude,
  stdLibraryFile,
  scaffoldError,
  scaffoldProblem,
  synthesise,
  projectTex,
  type Synthesis,
  scaffoldRoles,
  parseNotes,
  handoffPrompt,
  roundEdit,
  stampEdit,
  stepStatuses,
  nextSpeaker,
  STEP_VERDICT_TEXT,
  type StepStatus,
  applyChanges,
  parseProject,
  type NotesDoc,
  runTest,
  runProblemTest,
  composeContext,
  shrinkInstance,
  explainRow,
  explainQuery,
  type Gadget,
  saveInstance,
  testSubject,
  type Test,
  SCAFFOLD_SHAPES,
  SCAFFOLD_WITNESSES,
  type ScaffoldShape,
  type ScaffoldWitness,
} from '@gadgetlab/core';
import { CLINGO_VERSION, CLINGO_WASM_VERSION } from '@gadgetlab/engine';
import { createNodePool } from '@gadgetlab/engine/node';
import { initCommand, takeCommand } from './review';

const USAGE = `Usage: gadgetlab check <project.gdg> [--only <name>] [--json] [--no-tests] [--no-cache]
       gadgetlab export <project.gdg> <name> [--out <dir>]
       gadgetlab decide <project.gdg> [<instance> ...] [--json] [--calls <n>]
       gadgetlab new problem <name> --shape <shape> --witness <witness> [--pred <role>=<name> ...] [--blocks]
       gadgetlab synth <project.gdg> [<synthesis> ...] [--json]
       gadgetlab tex <project.gdg> [<name> ...] [--out <dir>] [--no-tests] [--no-cache]
       gadgetlab explain <project.gdg> <gadget> (--row "<atoms>" | --query "sat(…)") [--assuming <block>] [--json]
       gadgetlab shrink <project.gdg> <test> [--instance <n>] [--any] [--json]
       gadgetlab notes <project.gdg> [--json] [--prompt] [--stamp] [--round <text>] [--author ai|human] [--check] [--no-tests] [--no-cache]
       gadgetlab take <project.gdg> [--from <file|dir>] [--force] [--json]
       gadgetlab init [<dir>] [--force]
       gadgetlab --version`;

/**
 * The result cache on disk (M24): check results by fingerprint, so that
 * checking an unchanged block again is instant. The directory is
 * `$GADGETLAB_CACHE_DIR`, else `$XDG_CACHE_HOME/gadgetlab`, else
 * `~/.cache/gadgetlab`, with a subdirectory per version of the checker's
 * code (a hash of the core and engine sources), so that results of older
 * code are never reused. `--no-cache` (or `GADGETLAB_NO_CACHE=1`) turns it off.
 */
class DiskCache implements ResultCache<ObjectReport> {
  hits = 0;
  constructor(private readonly dir: string) {}
  private path(fp: string) {
    return join(this.dir, `${fp.replace(/^sha256:/, '')}.json`);
  }
  async get(fp: string): Promise<ObjectReport | undefined> {
    try {
      const r = JSON.parse(await readFile(this.path(fp), 'utf8')) as ObjectReport;
      this.hits++;
      return r;
    } catch {
      return undefined;
    }
  }
  async set(fp: string, value: ObjectReport): Promise<void> {
    // the solver calls hold whole source files; they are only needed by `export`, which never reads the cache
    const { calls: _calls, ...rest } = value;
    try {
      await mkdir(this.dir, { recursive: true });
      const tmp = `${this.path(fp)}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(rest), 'utf8');
      await rename(tmp, this.path(fp));
    } catch {
      // a cache that cannot be written is no cache
    }
  }
}

/** A hash of the sources of core and engine: the version of the checker's code. */
async function codeVersion(): Promise<string> {
  const h = createHash('sha256');
  for (const pkg of ['core', 'engine']) {
    const dir = new URL(`../../${pkg}/src/`, import.meta.url);
    let files: string[] = [];
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.ts')).sort();
    } catch {
      // not a source checkout: the tool's version stands in
    }
    for (const f of files) h.update(f).update(await readFile(new URL(f, dir)));
  }
  return `${VERSION}-${h.digest('hex').slice(0, 16)}`;
}

/** The disk cache, unless `--no-cache` was given or the environment turns it off. */
async function diskCache(enabled: boolean): Promise<DiskCache | undefined> {
  if (!enabled || process.env.GADGETLAB_NO_CACHE === '1') return undefined;
  const base =
    process.env.GADGETLAB_CACHE_DIR ??
    join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'gadgetlab');
  return new DiskCache(join(base, await codeVersion()));
}

/** The bundled standard library (M15): `library/` of the repository. */
const LIBRARY_DIR = new URL('../../../library/', import.meta.url);

/** Reads local files from disk, https URLs over the network, and `std:` from the library. */
async function load(path: string): Promise<string> {
  if (isStdInclude(path)) return readFile(new URL(stdLibraryFile(path), LIBRARY_DIR), 'utf8');
  if (/^https:\/\//i.test(path)) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
    return r.text();
  }
  return readFile(path, 'utf8');
}

export function formatDiagnostic(d: ProjectDiagnostic): string {
  const where = d.file
    ? `${d.file}${d.line ? `:${d.line}:${d.col ?? 1}` : ''}: `
    : d.block
      ? `${d.block}: `
      : '';
  return `${where}${d.severity}${d.code ? `[${d.code}]` : ''}: ${d.message}`;
}

/** Formats a relation as an aligned table with one column per port and summary. */
export function formatRelation(o: ObjectReport): string[] {
  return formatTable(o.relation!);
}

function formatTable(rel: ReturnType<typeof relationTable>, indent = '  '): string[] {
  const header = rel.columns.map((c) => (c.kind === 'summary' ? `summary ${c.key}` : c.key));
  const body = rel.cells.map((row) => row.map((cell) => (cell.length ? cell.join(',') : '-')));
  const widths = header.map((h, k) => Math.max(h.length, ...body.map((r) => r[k]!.length)));
  const line = (cells: string[]) =>
    indent +
    cells
      .map((c, k) => c.padEnd(widths[k]!))
      .join('  ')
      .trimEnd();
  return [line(header), ...body.map(line)];
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** A property's result: one line, plus per binding of a sweep, plus counterexamples. */
function formatProperty(o: ObjectReport): string[] {
  const out: string[] = [];
  const bindings = o.bindings ?? [];
  const stats = (b: NonNullable<ObjectReport['bindings']>[number]) =>
    `${plural(b.stats.queries, 'query', 'queries')}: ${b.stats.lookups} from the table, ${plural(b.stats.solverCalls, 'solver call')}`;
  const swept = bindings.length > 1 || Object.keys(bindings[0]?.params ?? {}).length > 0;
  const label = (b: NonNullable<ObjectReport['bindings']>[number]) =>
    [
      b.side ? `${b.side} side` : '',
      Object.entries(b.params)
        .map(([k, v]) => `${k} = ${v}`)
        .join(', '),
    ]
      .filter(Boolean)
      .join(', ');
  const head = `property ${o.name}: ${statusLabel(o.status)}`;
  if (!swept && bindings[0]) {
    const b = bindings[0];
    out.push(`${head} (${b.message ? `${b.message}; ` : ''}${stats(b)})`);
  } else out.push(`${head}${o.message ? ` (${o.message})` : ''}`);
  for (const b of bindings) {
    const indent = swept ? '    ' : '  ';
    if (swept) {
      out.push(
        `  ${label(b)}: ${statusLabel(b.status)} (${b.message ? `${b.message}; ` : ''}${stats(b)})`,
      );
    }
    const cex = b.counterexample;
    if (!cex) continue;
    out.push(
      cex.binding.length
        ? `${indent}falsified at ${cex.binding.map((x) => `${x.variable} = ${x.value}`).join(', ')}:`
        : `${indent}false:`,
    );
    for (const q of cex.queries) {
      out.push(`${indent}  ${q.query} is ${q.value}${q.via === 'table' ? '' : ' (solver)'}`);
      if (q.witness) out.push(`${indent}    witness: ${q.witness.join(' ') || '(no atoms)'}`);
    }
  }
  if (bindings.length === 0 && o.message) out[0] = `${head} (${o.message})`;
  return out;
}

/** A contract's or an `implement` statement's result, with the rows that differ. */
function formatContract(o: ObjectReport, ports: string[]): string[] {
  const c = o.contract!;
  const sizes =
    c.realised !== undefined && c.allowed !== undefined
      ? `; ${plural(c.realised, 'row')} realisable, ${plural(c.allowed, 'row')} allowed`
      : '';
  const out = [
    `${o.kind} ${o.name}: ${statusLabel(o.status)} (${c.mode}${sizes}${o.message ? `; ${o.message}` : ''})`,
  ];
  const show = (title: string, rows: string[][]) => {
    if (!rows.length) return;
    out.push(`  ${title}: ${plural(rows.length, 'row')}`);
    out.push(...formatTable(relationTable({ ports, rows }), '    '));
  };
  if (c.diff && o.status === 'refuted') {
    if (c.mode !== 'complete') show('realisable but not allowed', c.diff.notAllowed);
    if (c.mode !== 'sound') show('allowed but not realisable', c.diff.notRealisable);
  }
  return out;
}

/** A composite: its status, the relation of each side, and the rows that differ. */
function formatComposite(o: ObjectReport): string[] {
  const out = [
    `composite ${o.name}: ${statusLabel(o.status)}${o.message ? ` (${o.message})` : ''}`,
  ];
  const sides = Object.entries(o.sides ?? {});
  for (const [side, rel] of sides)
    out.push(`  ${side} relation: ${plural(rel.rows.length, 'row')}`);
  const ref = o.refinement;
  if (ref && (ref.onlyAbstract.length || ref.onlyConcrete.length)) {
    const ports = o.relation?.ports ?? sides[0]?.[1].ports ?? [];
    for (const [title, rows] of [
      ['only in the abstract relation', ref.onlyAbstract],
      ['only in the concrete relation', ref.onlyConcrete],
    ] as const) {
      if (!rows.length) continue;
      out.push(`  ${title}: ${plural(rows.length, 'row')}`);
      out.push(...formatTable(relationTable({ ports, rows }), '    '));
    }
  } else if (o.relation && o.relation.rows.length) out.push(...formatRelation(o));
  out.push('');
  return out;
}

/** How many failing instances the text output prints in full. */
const SHOWN_FAILURES = 5;

function formatTest(o: ObjectReport): string[] {
  const t = o.test!;
  const s = t.summary;
  const out = [
    `test ${o.name}: ${statusText(o.status, s.decided)}${o.message ? ` (${o.message})` : ''}`,
  ];
  if (s.instances === 0) return [...out, ''];
  const overBudget = t.rows.filter((r) => r.overBudget).length;
  const [left, right] = s.subject === 'problem' ? ['encoding', 'reference'] : ['source', 'target'];
  out.push(
    `  instances: ${s.instances}${s.complete ? ' (all there are)' : ''}; ${left} ${s.source.yes} yes, ${s.source.no} no; ` +
      `${right} ${s.target.yes} yes, ${s.target.no} no${s.levels.length ? ` (${s.levels.join(' and ')})` : ''}; ` +
      `${s.failures} failing, ${s.timeouts - overBudget} timed out` +
      `${overBudget ? `, ${overBudget} over the limit on solver calls` : ''}${s.errors ? `, ${s.errors} with errors` : ''}`,
  );
  if (s.renamed)
    out.push(
      `  up to renaming: ${s.renamed.dropped} renamed instances left out${s.renamed.exact ? '' : ' (approximately)'}`,
    );
  if (s.balance)
    out.push(
      `  balanced: ${s.balance.yes} yes and ${s.balance.no} no kept, ${s.balance.dropped} dropped`,
    );
  const maps = Object.entries(s.maps);
  if (maps.length)
    out.push(
      `  witness maps: ${maps.map(([name, m]) => `${name} ${m.checked - m.failed}/${m.checked}`).join(', ')}`,
    );
  for (const d of s.depends ?? [])
    out.push(
      `  ${d.text}: ${d.compared} of ${d.groups} groups with two or more instances, ${d.failed} instances failing`,
    );
  for (const w of s.warnings ?? []) out.push(`  warning: ${w}`);
  for (const c of s.claims ?? [])
    out.push(`  ${c.text}: ${c.checked - c.failed} of ${c.checked} instances within the bound`);
  if (s.growth)
    out.push(
      `  growth of the image (elements) in n, per k: ${s.growth.byK.map((g) => `k = ${g.k}: n^${g.exponent}`).join(', ')}`,
    );
  const counted = t.rows.filter((r) => r.counts?.source !== undefined);
  if (counted.length)
    out.push(
      `  solutions counted: ${counted.length} instances, at most ${Math.max(...counted.map((r) => r.counts!.source!))} per source instance`,
    );
  if (t.coverage) {
    const blocks = t.coverage.rules.filter((b) => b.rules.length && b.runs);
    if (blocks.length)
      out.push(
        `  coverage of rules: ${blocks.map((b) => `${b.block} ${b.rules.filter((r) => r.fired).length}/${b.rules.length}`).join(', ')}`,
      );
    for (const b of blocks)
      for (const r of b.rules.filter((x) => x.fired === 0))
        out.push(`    never fired: ${b.block} line ${r.line}: ${r.text}`);
    if (t.coverage.rows?.length)
      out.push(
        `  coverage of relation rows: ${t.coverage.rows.map((r) => `${r.gadget} ${r.used}/${r.rows}`).join(', ')}`,
      );
  }
  const sizes = t.rows.flatMap((r) => (r.targetSize ? [r.targetSize] : []));
  if (sizes.length) {
    const max = (f: (x: { elements: number; facts: number }) => number) =>
      Math.max(...sizes.map(f));
    out.push(`  largest target: ${max((x) => x.elements)} elements, ${max((x) => x.facts)} facts`);
  }
  const bad = t.rows.filter((r) => r.outcome === 'fail' || r.outcome === 'error');
  for (const r of bad.slice(0, SHOWN_FAILURES)) {
    out.push(
      `  instance ${r.index + 1}${r.name ? ` (${r.name})` : ''}: ${r.facts.map((f) => `${f}.`).join(' ')}`,
    );
    for (const f of r.failures) {
      // these kinds say what they found only in their message
      const told = [
        'error',
        'count-mismatch',
        'no-solution',
        'dependency',
        'reference-mismatch',
        'parameter-bound',
        'size-bound',
      ].includes(f.kind);
      out.push(
        `    ${failureLabel(f.kind)}${f.level ? ` (${f.level})` : ''}${told ? `: ${f.message}` : ''}`,
      );
      if (f.kind === 'dependency') continue;
      if (f.input) out.push(`      witness: ${f.input.join(' ') || '(empty)'}`);
      if (f.derived) out.push(`      derived: ${f.derived.join(' ') || '(nothing)'}`);
    }
  }
  if (bad.length > SHOWN_FAILURES)
    out.push(`  … and ${bad.length - SHOWN_FAILURES} more failing instances (see --json)`);
  out.push('');
  return out;
}

function formatText(report: CheckReport, file: string, project: Project): string {
  const out: string[] = [];
  for (const d of report.diagnostics) out.push(formatDiagnostic(d));
  if (report.diagnostics.length) out.push('');
  const portsOf = (name: string): string[] => {
    const c = project.byName.get(name);
    const g =
      c && c.kind === 'contract'
        ? project.byName.get(c.gadget.name)
        : c && c.kind === 'implement'
          ? project.byName.get(c.stub.name)
          : undefined;
    return g && g.kind === 'gadget' ? g.ports.map((p) => p.key) : [];
  };
  for (const o of report.objects) {
    if (o.kind === 'composite' && (o.sides || o.relation)) {
      out.push(...formatComposite(o));
    } else if (o.status === 'ok' && o.relation) {
      const n = o.relation.rows.length;
      out.push(
        `${o.kind} ${o.name}: relation with ${n} row${n === 1 ? '' : 's'}${o.kind === 'stub' ? ' (its exact contract)' : ''}`,
      );
      if (n > 0) out.push(...formatRelation(o));
      out.push('');
    } else if (o.kind === 'test' && o.test) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(...formatTest(o));
    } else if (o.kind === 'instance' && o.known) {
      out.push(`instance ${o.name}: ${statusLabel(o.status)}${o.message ? ` (${o.message})` : ''}`);
      if (o.status === 'refuted' && o.known.witness?.length)
        out.push(`  solution: ${o.known.witness.join(' ')}`);
    } else if (o.kind === 'property' && o.bindings) {
      out.push(...formatProperty(o));
    } else if ((o.kind === 'contract' || o.kind === 'implement') && o.contract) {
      out.push(...formatContract(o, portsOf(o.name)));
    } else {
      out.push(
        `${o.kind} ${o.name}: ${statusLabel(o.status)}${o.message ? ` (${o.message})` : ''}`,
      );
    }
  }
  const errors = report.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = report.diagnostics.filter((d) => d.severity === 'warning').length;
  if (out.length && out[out.length - 1] !== '') out.push('');
  out.push(
    `${file}: ${report.ok ? 'ok' : 'FAILED'} (${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'})`,
  );
  return out.join('\n');
}

function relationJson(r: NonNullable<ObjectReport['relation']>) {
  return { ports: r.ports, columns: r.columns, rows: r.rows, table: r.cells };
}

function toJson(report: CheckReport, project: Project) {
  return {
    gadgetlab: VERSION,
    format: FORMAT_VERSION,
    clingo: CLINGO_VERSION,
    clingoWasm: CLINGO_WASM_VERSION,
    files: project.files.map((f) => f.name),
    ok: report.ok,
    diagnostics: report.diagnostics,
    objects: report.objects.map((o) => ({
      name: o.name,
      kind: o.kind,
      status: o.status,
      ...(o.message ? { message: o.message } : {}),
      ...(o.timeMs !== undefined ? { timeMs: Math.round(o.timeMs * 10) / 10 } : {}),
      ...(o.fingerprint ? { fingerprint: o.fingerprint } : {}),
      ...(o.bindings
        ? {
            bindings: o.bindings.map((b) => ({
              ...b,
              timeMs: Math.round(b.timeMs * 10) / 10,
            })),
          }
        : {}),
      ...(o.contract ? { contract: o.contract } : {}),
      ...(o.relation ? { relation: relationJson(o.relation) } : {}),
      ...(o.sides
        ? {
            sides: Object.fromEntries(
              Object.entries(o.sides).map(([k, v]) => [k, relationJson(v)]),
            ),
          }
        : {}),
      ...(o.refinement ? { refinement: o.refinement } : {}),
      ...(o.known ? { known: o.known } : {}),
      ...(o.test
        ? {
            test: {
              options: o.test.options,
              summary: o.test.summary,
              // every instance that did not pass; passing rows are summarised
              rows: o.test.rows
                .filter((r) => r.outcome !== 'pass')
                .map((r) => ({ ...r, timeMs: Math.round(r.timeMs * 10) / 10 })),
              ...(o.test.coverage ? { coverage: o.test.coverage } : {}),
            },
          }
        : {}),
    })),
  };
}

async function check(args: string[]): Promise<number> {
  let file: string | undefined;
  let only: string | undefined;
  let json = false;
  let tests = true;
  let useCache = true;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
    else if (a === '--no-tests') tests = false;
    else if (a === '--no-cache') useCache = false;
    else if (a === '--only') {
      only = args[++k];
      if (only === undefined) {
        console.error('gadgetlab check: --only needs a block name');
        return 2;
      }
    } else if (a.startsWith('-')) {
      console.error(`gadgetlab check: unknown option ${a}\n${USAGE}`);
      return 2;
    } else if (file === undefined) file = a;
    else {
      console.error(`gadgetlab check: one project file at a time\n${USAGE}`);
      return 2;
    }
  }
  if (file === undefined) {
    console.error(USAGE);
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab check: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  if (only !== undefined && !project.byName.has(only)) {
    console.error(`gadgetlab check: no block named \`${only}\` in ${file}`);
    return 2;
  }
  // a pool: the instances of a test fan out over several engines
  const engine = createNodePool();
  const tty = process.stderr.isTTY && !json;
  const cache = await diskCache(useCache);
  try {
    const report = await checkProject(project, engine, {
      ...(only !== undefined ? { only } : {}),
      ...(cache ? { cache } : {}),
      tests,
      concurrency: engine.size,
      ...(tty
        ? {
            onProgress: (name, p) =>
              process.stderr.write(
                `\r\x1b[Ktest ${name}: ${p.done}/${p.total} instances, ${p.failures} failing`,
              ),
          }
        : {}),
    });
    if (tty) process.stderr.write('\r\x1b[K');
    console.log(
      json ? JSON.stringify(toJson(report, project), null, 2) : formatText(report, file, project),
    );
    if (!json && cache?.hits)
      console.log(
        `${cache.hits} result${cache.hits === 1 ? '' : 's'} from the cache of unchanged checks (--no-cache checks again)`,
      );
    return report.ok ? 0 : 1;
  } finally {
    await engine.dispose();
  }
}

async function exportCommand(args: string[]): Promise<number> {
  const positional: string[] = [];
  let out = '.';
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--out') {
      const v = args[++k];
      if (v === undefined) {
        console.error('gadgetlab export: --out needs a directory');
        return 2;
      }
      out = v;
    } else if (a.startsWith('-')) {
      console.error(`gadgetlab export: unknown option ${a}\n${USAGE}`);
      return 2;
    } else positional.push(a);
  }
  if (positional.length !== 2) {
    console.error(USAGE);
    return 2;
  }
  const [file, name] = positional as [string, string];
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab export: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  if (!project.byName.has(name)) {
    console.error(`gadgetlab export: no block named \`${name}\` in ${file}`);
    return 2;
  }
  const engine = createNodePool();
  try {
    const { object, files } = await exportCheck(project, name, engine);
    await mkdir(out, { recursive: true });
    for (const f of files) {
      await writeFile(join(out, f.file), f.text, 'utf8');
      console.log(`${join(out, f.file)}\n  ${f.command}`);
    }
    console.log(
      `${object.kind} ${name}: ${statusLabel(object.status)}; ${files.length} file${files.length === 1 ? '' : 's'} written`,
    );
    return 0;
  } catch (e) {
    console.error(`gadgetlab export: ${(e as Error).message}`);
    return 1;
  } finally {
    await engine.dispose();
  }
}

/**
 * Decides `instance` blocks: is each a yes-instance of its problem? Instances
 * of quantified problems are decided by the quantified solver (spec §7).
 */
async function decide(args: string[]): Promise<number> {
  const positional: string[] = [];
  let json = false;
  let calls: number | undefined;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
    else if (a === '--calls') {
      calls = Number(args[++k]);
      if (!Number.isInteger(calls) || calls < 0) {
        console.error('gadgetlab decide: --calls needs a number of solver calls');
        return 2;
      }
    } else if (a.startsWith('-')) {
      console.error(`gadgetlab decide: unknown option ${a}\n${USAGE}`);
      return 2;
    } else positional.push(a);
  }
  const [file, ...names] = positional;
  if (file === undefined) {
    console.error(USAGE);
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab decide: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  const all = project.blocks.filter((b): b is Instance => b.kind === 'instance');
  const chosen: Instance[] = [];
  for (const n of names) {
    const b = all.find((i) => i.name === n);
    if (!b) {
      console.error(`gadgetlab decide: no instance named \`${n}\` in ${file}`);
      return 2;
    }
    chosen.push(b);
  }
  const instances = names.length ? chosen : all;
  const errors = [...project.diagnostics, ...lint(project)].filter((d) => d.severity === 'error');
  if (errors.length) {
    for (const d of errors) console.error(formatDiagnostic(d));
    console.error(`gadgetlab decide: fix the errors in ${file} first`);
    return 1;
  }
  const engine = createNodePool();
  try {
    const results: { instance: Instance; quantified: boolean; d: InstanceDecision }[] = [];
    for (const instance of instances) {
      const problem = project.byName.get(instance.problem.name);
      const d = await decideInstance(project, instance, engine, {
        ...(calls !== undefined ? { limits: { quantifiedCalls: calls } } : {}),
      });
      results.push({
        instance,
        quantified: problem?.kind === 'problem' && isQuantified(problem),
        d,
      });
    }
    if (json) {
      console.log(
        JSON.stringify(
          {
            tool: { name: 'gadgetlab', version: VERSION },
            file,
            instances: results.map(({ instance, quantified, d }) => ({
              name: instance.name,
              problem: instance.problem.name,
              quantified,
              answer: d.answer,
              ...(d.message ? { message: d.message } : {}),
              ...(d.move ? { move: d.move } : {}),
              ...(d.witness ? { witness: d.witness } : {}),
              ...(d.stats ? { solverCalls: d.stats.calls, shortcut: d.stats.shortcut } : {}),
            })),
          },
          null,
          2,
        ),
      );
    } else {
      for (const { instance, d } of results) {
        const how = d.stats
          ? ` (quantified solver, ${plural(d.stats.calls, 'solver call')}${d.stats.shortcut ? ', shortcut' : ''})`
          : '';
        const answer =
          d.answer === 'yes' || d.answer === 'no'
            ? `${d.answer}-instance`
            : d.answer === 'unknown'
              ? `Unknown: ${d.message ?? 'no result'}`
              : `Error: ${d.message ?? 'error'}`;
        console.log(`instance ${instance.name} : ${instance.problem.name}: ${answer}${how}`);
        if (d.move && (d.answer === 'yes' || d.answer === 'no'))
          console.log(
            `  ${moveCaption(d.move, d.answer)}: ${d.move.atoms.join(' ') || '(no atoms)'}`,
          );
        if (d.witness) console.log(`  a solution: ${d.witness.join(' ') || '(no atoms)'}`);
        for (const x of d.diagnostics) console.log(`  ${formatDiagnostic(x)}`);
      }
      if (instances.length === 0) console.log(`${file}: no instance blocks`);
    }
    return results.every((r) => r.d.answer === 'yes' || r.d.answer === 'no') ? 0 : 1;
  } finally {
    await engine.dispose();
  }
}

/**
 * `gadgetlab new problem <name> --shape S --witness W`: prints a new problem
 * (the problem wizard of M14) as a complete file, or with `--blocks` as blocks
 * to paste into a project.
 */
function newCommand(args: string[]): number {
  const [what, name, ...rest] = args;
  const usage = () => {
    console.error(
      `${USAGE}\n\nshapes: ${SCAFFOLD_SHAPES.join(', ')}\nwitnesses: ${SCAFFOLD_WITNESSES.join(', ')}\n` +
        SCAFFOLD_SHAPES.map(
          (s) =>
            `roles of ${s}: ${scaffoldRoles(s)
              .map((r) => r.role)
              .join(', ')}, witness`,
        ).join('\n'),
    );
    return 2;
  };
  if (what !== 'problem' || !name) return usage();
  let shape: string | undefined;
  let witness: string | undefined;
  let header = true;
  const names: Record<string, string> = {};
  for (let k = 0; k < rest.length; k++) {
    const a = rest[k]!;
    if (a === '--shape') shape = rest[++k];
    else if (a === '--witness') witness = rest[++k];
    else if (a === '--blocks') header = false;
    else if (a === '--pred') {
      const m = /^(\w+)=(.+)$/.exec(rest[++k] ?? '');
      if (!m) {
        console.error('gadgetlab new: --pred takes <role>=<name>, such as --pred edge=adj');
        return 2;
      }
      names[m[1]!] = m[2]!;
    } else {
      console.error(`gadgetlab new: unknown option ${a}`);
      return usage();
    }
  }
  if (!shape || !witness) return usage();
  const opts = {
    name,
    shape: shape as ScaffoldShape,
    witness: witness as ScaffoldWitness,
    names,
    header,
  };
  const problem = scaffoldError(opts);
  if (problem) {
    console.error(`gadgetlab new: ${problem}`);
    return 2;
  }
  process.stdout.write(scaffoldProblem(opts));
  return 0;
}

/**
 * `gadgetlab synth <project.gdg> [<synthesis> ...] [--json]`: runs synthesis
 * blocks (M17), all of them when none is named. Prints each result and the
 * gadget found; exit code 0 when every search ended definitely (found or
 * none), 1 when one was unknown or failed, 2 on a usage error.
 */
async function synthCommand(args: string[]): Promise<number> {
  const json = args.includes('--json');
  const bad = args.find((a) => a.startsWith('-') && a !== '--json');
  if (bad) {
    console.error(`gadgetlab synth: unknown option ${bad}\n${USAGE}`);
    return 2;
  }
  const [file, ...names] = args.filter((a) => !a.startsWith('-'));
  if (!file) {
    console.error(USAGE);
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab synth: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  const errors = [...project.diagnostics, ...lint(project)].filter((d) => d.severity === 'error');
  if (errors.length) {
    for (const d of errors) console.error(formatDiagnostic(d));
    console.error(`gadgetlab synth: fix the errors in ${file} first`);
    return 1;
  }
  const blocks = project.blocks.filter((b): b is Synthesis => b.kind === 'synthesis');
  for (const n of names)
    if (!blocks.some((b) => b.name === n)) {
      console.error(`gadgetlab synth: no synthesis block named \`${n}\` in ${file}`);
      return 2;
    }
  const chosen = names.length ? blocks.filter((b) => names.includes(b.name)) : blocks;
  if (chosen.length === 0) {
    console.error(`gadgetlab synth: ${file} has no synthesis block`);
    return 2;
  }
  const engine = createNodePool();
  let failed = false;
  const out: unknown[] = [];
  try {
    for (const b of chosen) {
      const r = await synthesise(project, b, engine);
      if (r.status === 'unknown' || r.status === 'error') failed = true;
      if (json) {
        out.push({ name: b.name, ...r, timeMs: Math.round(r.timeMs) });
        continue;
      }
      console.log(`synthesis ${b.name}: ${r.status} (${r.message})`);
      console.log(
        `  ${r.stats.candidates} candidates, ${r.stats.learned} learned constraints, ${r.stats.solverCalls} solver calls, ${(r.timeMs / 1000).toFixed(1)} s, mode ${r.mode}`,
      );
      if (r.gadget) console.log(`\n${r.gadget.text}`);
    }
  } finally {
    await engine.dispose();
  }
  if (json) console.log(JSON.stringify({ gadgetlab: VERSION, file, results: out }, null, 2));
  return failed ? 1 : 0;
}

/**
 * `gadgetlab tex <project.gdg> [<name> ...] [--out <dir>] [--no-tests]`
 * (M18): checks the project and writes its write-up as LaTeX: a TikZ figure
 * and relation table per gadget and instance, `summary.tex` with what was
 * checked, and `writeup.tex`, which inputs them. Exit code 0 when written.
 */
async function texCommand(args: string[]): Promise<number> {
  let out = 'tex';
  let tests = true;
  let useCache = true;
  const positional: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--out') {
      const v = args[++k];
      if (!v) {
        console.error('gadgetlab tex: --out needs a directory');
        return 2;
      }
      out = v;
    } else if (a === '--no-tests') tests = false;
    else if (a === '--no-cache') useCache = false;
    else if (a.startsWith('-')) {
      console.error(`gadgetlab tex: unknown option ${a}\n${USAGE}`);
      return 2;
    } else positional.push(a);
  }
  const [file, ...names] = positional;
  if (!file) {
    console.error(USAGE);
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab tex: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  for (const n of names)
    if (!project.byName.has(n)) {
      console.error(`gadgetlab tex: no block named \`${n}\` in ${file}`);
      return 2;
    }
  const engine = createNodePool();
  try {
    const cache = await diskCache(useCache);
    const report = await checkProject(project, engine, {
      tests,
      concurrency: engine.size,
      ...(cache ? { cache } : {}),
    });
    const files = await projectTex(project, report, engine, names.length ? { names } : {});
    await mkdir(out, { recursive: true });
    for (const f of files) await writeFile(join(out, f.file), f.text, 'utf8');
    console.log(`wrote ${files.map((f) => join(out, f.file)).join(', ')}`);
    console.log(`compile ${join(out, 'writeup.tex')} with pdflatex, or \\input the pieces`);
    return 0;
  } finally {
    await engine.dispose();
  }
}

/**
 * `gadgetlab shrink <project.gdg> <test> [--instance <n>] [--any] [--json]`
 * (M20): runs a test, takes its smallest failing instance (or instance n),
 * and shrinks it to a small one that fails the same way, within the test's
 * family unless `--any`. Prints the result as an `instance` block. Exit code
 * 0 when an instance was shrunk or is already small, 1 when the test does not
 * fail or shrinking failed, 2 on a usage error.
 */
async function shrinkCommand(args: string[]): Promise<number> {
  let json = false;
  let any = false;
  let instance: number | undefined;
  const positional: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
    else if (a === '--any') any = true;
    else if (a === '--instance') {
      instance = Number(args[++k]);
      if (!Number.isInteger(instance) || instance < 1) {
        console.error('gadgetlab shrink: --instance needs an instance number, from 1');
        return 2;
      }
    } else if (a.startsWith('-')) {
      console.error(`gadgetlab shrink: unknown option ${a}\n${USAGE}`);
      return 2;
    } else positional.push(a);
  }
  const [file, name] = positional;
  if (!file || !name || positional.length > 2) {
    console.error(USAGE);
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab shrink: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  const test = project.byName.get(name);
  if (test?.kind !== 'test') {
    console.error(`gadgetlab shrink: no test named \`${name}\` in ${file}`);
    return 2;
  }
  const engine = createNodePool();
  try {
    const ctx = composeContext(project, engine);
    const subject = testSubject(project, test as Test);
    const run =
      subject?.kind === 'problem'
        ? await runProblemTest(test as Test, subject.problem, ctx, { concurrency: engine.size })
        : await runTest(test as Test, ctx, { concurrency: engine.size });
    const failing = run.rows.filter((r) => r.outcome === 'fail');
    const row =
      instance !== undefined
        ? run.rows.find((r) => r.index === instance! - 1)
        : [...failing].sort((a, b) => a.facts.length - b.facts.length || a.index - b.index)[0];
    if (!row || row.outcome !== 'fail') {
      console.error(
        `gadgetlab shrink: ${instance !== undefined ? `instance ${instance} of ${name} does not fail` : `test ${name} has no failing instance (${run.message})`}`,
      );
      return 1;
    }
    const r = await shrinkInstance(project, test as Test, row.facts, engine, {
      ...(any ? { within: 'any' as const } : {}),
    });
    if (json) {
      console.log(
        JSON.stringify(
          {
            gadgetlab: VERSION,
            file,
            test: name,
            instance: row.index + 1,
            ...r,
            timeMs: Math.round(r.timeMs),
          },
          null,
          2,
        ),
      );
      return r.status === 'shrunk' || r.status === 'minimal' ? 0 : 1;
    }
    console.log(`shrink instance ${row.index + 1} of ${name}: ${r.status} (${r.message})`);
    if (r.status === 'shrunk' || r.status === 'minimal') {
      const problem =
        subject?.kind === 'problem'
          ? subject.problem.name
          : getProblemOfReduction(project, test as Test);
      const saved = saveInstance(
        project,
        name,
        problem,
        r.facts,
        `${name}_shrunk`,
        `shrunk counterexample of test ${name}`,
      );
      console.log(`\n${saved.text}`);
    }
    return r.status === 'shrunk' || r.status === 'minimal' ? 0 : 1;
  } finally {
    await engine.dispose();
  }
}

/**
 * `gadgetlab explain <project.gdg> <gadget> (--row "<atoms>" | --query "sat(…)")
 * [--assuming <block>] [--json]` (M20): a minimal set of the gadget's facts
 * that rules out an interface state (a row such as "state(a,tt) state(out,ff)",
 * given in full) or makes a `sat(…)` query false. Exit code 0 when explained,
 * 1 when the state is realisable or the query true, 2 on a usage error.
 */
async function explainCommand(args: string[]): Promise<number> {
  let json = false;
  let row: string | undefined;
  let query: string | undefined;
  let assuming: string | undefined;
  const positional: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
    else if (a === '--row') row = args[++k];
    else if (a === '--query') query = args[++k];
    else if (a === '--assuming') assuming = args[++k];
    else if (a.startsWith('-')) {
      console.error(`gadgetlab explain: unknown option ${a}\n${USAGE}`);
      return 2;
    } else positional.push(a);
  }
  const [file, name] = positional;
  if (!file || !name || (row === undefined) === (query === undefined)) {
    console.error(
      `gadgetlab explain: give a project, a gadget, and one of --row or --query\n${USAGE}`,
    );
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab explain: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  const g = project.byName.get(name);
  if (g?.kind !== 'gadget') {
    console.error(`gadgetlab explain: no gadget named \`${name}\` in ${file}`);
    return 2;
  }
  const a = assuming !== undefined ? project.byName.get(assuming) : undefined;
  if (assuming !== undefined && a?.kind !== 'contract' && a?.kind !== 'property') {
    console.error(
      `gadgetlab explain: --assuming names a contract or property, not \`${assuming}\``,
    );
    return 2;
  }
  const engine = createNodePool();
  try {
    const opts = a && (a.kind === 'contract' || a.kind === 'property') ? { assuming: a } : {};
    const atoms = row?.match(/[a-z_][A-Za-z0-9_]*\((?:[^()]|\([^()]*\))*\)/g) ?? [];
    const r = query
      ? await explainQuery(project, g as Gadget, query, engine, opts)
      : await explainRow(project, g as Gadget, atoms, engine, opts);
    if (json)
      console.log(JSON.stringify({ gadgetlab: VERSION, file, gadget: name, ...r }, null, 2));
    else {
      console.log(`explain ${name}: ${r.status} (${r.message})`);
      if (r.facts.length) console.log(`  ${r.facts.map((f) => `${f}.`).join(' ')}`);
    }
    return r.status === 'explained' ? 0 : r.status === 'realisable' ? 1 : 1;
  } finally {
    await engine.dispose();
  }
}

function getProblemOfReduction(project: Project, test: Test): string {
  const red = project.byName.get(test.reduction.name);
  return red?.kind === 'reduction' ? red.source.name : test.reduction.name;
}

/** The statuses of a check report, by block name. */
function statusesOf(report: CheckReport): Map<string, string> {
  return new Map(report.objects.map((o) => [o.name, o.status]));
}

/** Notes as JSON for agents: threads, sketch, rounds, stamp and problems. */
function notesJson(doc: NotesDoc, project: Project, steps?: Map<string, StepStatus>) {
  const file = project.files[0];
  return {
    revision: doc.revision,
    rounds: doc.rounds.map(({ n, author, text, line }) => ({ n, author, text, line })),
    sketch: doc.sketch.map((s) => ({
      step: s.step,
      text: s.text,
      line: s.line,
      implementedBy: [...doc.implements].filter(([, ss]) => ss.includes(s.step)).map(([b]) => b),
      // M25, with --check: what the checks say about the step
      ...(steps ? { status: steps.get(s.step)!.verdict, blocks: steps.get(s.step)!.blocks } : {}),
    })),
    threads: doc.threads.map((t) => ({
      id: t.id,
      kind: t.kind,
      author: t.author,
      ...(t.status ? { status: t.status } : {}),
      steps: t.steps,
      ...(t.block ? { block: t.block } : {}),
      ...(t.anchorLine ? { anchorLine: t.anchorLine } : {}),
      ...(t.anchorEnd ? { anchorEnd: t.anchorEnd } : {}),
      line: t.line,
      text: t.text,
      replies: t.replies.map(({ author, text, line }) => ({ author, text, line })),
      waitingFor: nextSpeaker(t),
    })),
    ...(doc.checked
      ? {
          checked: {
            round: doc.checked.round,
            entries: Object.fromEntries(doc.checked.entries),
          },
        }
      : {}),
    problems: doc.problems.map((p) => ({
      line: file?.position(p.span.start).line,
      message: p.message,
    })),
  };
}

/**
 * `gadgetlab notes <project.gdg>` (M19): the review notes of a project. Lists
 * the sketch, the rounds and the threads; `--json` for agents; `--prompt`
 * prints the hand-off for the next round; `--stamp` checks the project and
 * writes the \`%@ checked\` stamp into the file, after a new round line when
 * `--round <text>` is given; `--round` alone (M25) adds only the round line,
 * without a check. Exit code 0, or 2 on a usage error.
 */
async function notesCommand(args: string[]): Promise<number> {
  let json = false;
  let prompt = false;
  let stamp = false;
  let checkFirst = false;
  let tests = true;
  let useCache = true;
  let round: string | undefined;
  let author: 'ai' | 'human' = 'ai';
  const positional: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
    else if (a === '--prompt') prompt = true;
    else if (a === '--stamp') stamp = true;
    else if (a === '--check') checkFirst = true;
    else if (a === '--no-tests') tests = false;
    else if (a === '--no-cache') useCache = false;
    else if (a === '--round') {
      round = args[++k];
      if (round === undefined) {
        console.error('gadgetlab notes: --round needs a summary of the round');
        return 2;
      }
    } else if (a === '--author') {
      const v = args[++k];
      if (v !== 'ai' && v !== 'human') {
        console.error('gadgetlab notes: --author is ai or human');
        return 2;
      }
      author = v;
    } else if (a.startsWith('-')) {
      console.error(`gadgetlab notes: unknown option ${a}\n${USAGE}`);
      return 2;
    } else positional.push(a);
  }
  const [file] = positional;
  if (!file || positional.length > 1) {
    console.error(USAGE);
    return 2;
  }
  let project: Project;
  try {
    project = await loadProject(file, load);
  } catch (e) {
    console.error(`gadgetlab notes: cannot read ${file}: ${(e as Error).message}`);
    return 2;
  }
  let doc = parseNotes(project);
  if (round !== undefined && !stamp) {
    if (prompt) {
      console.error('gadgetlab notes: --round goes with --stamp, or alone');
      return 2;
    }
    // M25: the round line alone, without a check: how the AI ends its round
    const text = applyChanges(project.files[0]!.text, [roundEdit(project, doc, author, round)]);
    await writeFile(file, text, 'utf8');
    console.log(
      `${file}: round ${parseNotes(parseProject(text, file)).revision} (${author}) added`,
    );
    return 0;
  }
  if (round !== undefined) {
    const text = applyChanges(project.files[0]!.text, [roundEdit(project, doc, author, round)]);
    project = await loadProject(file, (p) => (p === file ? Promise.resolve(text) : load(p)));
    doc = parseNotes(project);
  }
  // --stamp, --prompt and --check (M25) need the statuses: one check, from the cache where it can
  let report: CheckReport | undefined;
  if (stamp || prompt || checkFirst) {
    const engine = createNodePool();
    try {
      const cache = await diskCache(useCache);
      report = await checkProject(project, engine, {
        tests,
        concurrency: engine.size,
        ...(cache ? { cache } : {}),
      });
    } finally {
      await engine.dispose();
    }
  }
  if (report && (stamp || prompt)) {
    const statuses = statusesOf(report);
    if (stamp) {
      const text = applyChanges(project.files[0]!.text, [stampEdit(project, doc, statuses)]);
      await writeFile(file, text, 'utf8');
      const stamped = parseNotes(parseProject(text, file));
      console.log(
        `${file}: ${round !== undefined ? `round ${stamped.revision} added, ` : ''}stamped ${stamped.checked?.entries.size ?? 0} checked blocks for round ${stamped.checked?.round ?? 0}`,
      );
    }
    if (prompt) console.log(handoffPrompt(project, doc, statuses, file, undefined, report.objects));
    return 0;
  }
  const steps = report
    ? new Map(stepStatuses(doc, statusesOf(report), project).map((v) => [v.step, v]))
    : undefined;
  if (json) {
    console.log(
      JSON.stringify({ gadgetlab: VERSION, file, ...notesJson(doc, project, steps) }, null, 2),
    );
    return 0;
  }
  const out: string[] = [];
  out.push(`${file}: revision ${doc.revision}`);
  for (const r of doc.rounds)
    out.push(`  round ${r.n} (${r.author}): ${r.text.replace(/\n+/g, ' ')}`);
  if (doc.sketch.length) {
    out.push('', 'sketch:');
    for (const s of doc.sketch) {
      const by = [...doc.implements].filter(([, ss]) => ss.includes(s.step)).map(([b]) => b);
      out.push(`  ${s.step}: ${s.text.replace(/\n+/g, ' ')}`);
      const v = steps?.get(s.step);
      out.push(
        `      ${
          by.length
            ? `implemented by ${by.join(', ')}${
                v
                  ? `: ${STEP_VERDICT_TEXT[v.verdict]}${
                      v.blocks.some((b) => b.via)
                        ? ` (by the tests ${v.blocks
                            .filter((b) => b.via)
                            .map((b) => b.name)
                            .join(', ')})`
                        : ''
                    }`
                  : ''
              }`
            : 'not implemented yet'
        }`,
      );
    }
  }
  const open = doc.threads.filter((t) => t.status === 'open');
  const rest = doc.threads.filter((t) => t.status !== 'open');
  for (const [title, list] of [
    ['open threads', open],
    ['other notes', rest],
  ] as const) {
    if (!list.length) continue;
    out.push('', `${title}:`);
    for (const t of list) {
      out.push(
        `  #${t.id} ${t.kind} (${t.author}${t.status ? `, ${t.status}` : ''})${t.block ? ` on ${t.block}` : ''}${t.anchorLine ? (t.anchorEnd ? ` lines ${t.anchorLine}-${t.anchorEnd}` : ` line ${t.anchorLine}`) : ''}${t.steps.length ? ` [${t.steps.join(', ')}]` : ''}: ${t.text.replace(/\n+/g, ' ')}`,
      );
      for (const r of t.replies)
        out.push(`      reply (${r.author}): ${r.text.replace(/\n+/g, ' ')}`);
    }
  }
  if (doc.problems.length) {
    out.push('', 'malformed note lines:');
    for (const p of doc.problems)
      out.push(`  line ${project.files[0]!.position(p.span.start).line}: ${p.message}`);
  }
  if (!doc.any) out.push('  (no review notes: see the guide page "Reviewing with an AI")');
  console.log(out.join('\n'));
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === '--version' || command === '-v') {
    console.log(
      `gadgetlab ${VERSION} (format ${FORMAT_VERSION}, clingo-wasm ${CLINGO_WASM_VERSION}, clingo ${CLINGO_VERSION})`,
    );
    return 0;
  }
  if (command === 'check') return check(rest);
  if (command === 'export') return exportCommand(rest);
  if (command === 'decide') return decide(rest);
  if (command === 'new') return newCommand(rest);
  if (command === 'synth') return synthCommand(rest);
  if (command === 'tex') return texCommand(rest);
  if (command === 'notes') return notesCommand(rest);
  if (command === 'shrink') return shrinkCommand(rest);
  if (command === 'explain') return explainCommand(rest);
  if (command === 'take') return takeCommand(rest, USAGE);
  if (command === 'init') return initCommand(rest, USAGE);
  console.error(USAGE);
  return command === undefined || command === '--help' || command === '-h' ? 0 : 2;
}

process.exitCode = await main(process.argv.slice(2));
