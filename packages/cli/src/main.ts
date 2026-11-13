// The GadgetLab command-line checker (spec §9):
//   gadgetlab check <project.gdg> [--only <name>] [--json]
// Exit codes: 0 when every check passes, 1 on any error, Unknown or Refuted
// result, 2 on a usage error or an unreadable project file.
import { readFile } from 'node:fs/promises';
import {
  checkProject,
  FORMAT_VERSION,
  loadProject,
  VERSION,
  type CheckReport,
  type ObjectReport,
  type Project,
  type ProjectDiagnostic,
} from '@gadgetlab/core';
import { CLINGO_VERSION, CLINGO_WASM_VERSION } from '@gadgetlab/engine';
import { createNodeEngine } from '@gadgetlab/engine/node';

const USAGE = `Usage: gadgetlab check <project.gdg> [--only <name>] [--json]
       gadgetlab --version`;

/** Reads local files from disk and https URLs over the network. */
async function load(path: string): Promise<string> {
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
  const rel = o.relation!;
  const header = rel.columns.map((c) => (c.kind === 'summary' ? `summary ${c.key}` : c.key));
  const body = rel.cells.map((row) => row.map((cell) => (cell.length ? cell.join(',') : '-')));
  const widths = header.map((h, k) => Math.max(h.length, ...body.map((r) => r[k]!.length)));
  const line = (cells: string[]) =>
    '  ' +
    cells
      .map((c, k) => c.padEnd(widths[k]!))
      .join('  ')
      .trimEnd();
  return [line(header), ...body.map(line)];
}

function formatText(report: CheckReport, file: string): string {
  const out: string[] = [];
  for (const d of report.diagnostics) out.push(formatDiagnostic(d));
  if (report.diagnostics.length) out.push('');
  for (const o of report.objects) {
    if (o.status === 'ok' && o.relation) {
      const n = o.relation.rows.length;
      out.push(`gadget ${o.name}: relation with ${n} row${n === 1 ? '' : 's'}`);
      if (n > 0) out.push(...formatRelation(o));
      out.push('');
    } else {
      out.push(
        `${o.kind} ${o.name}: ${o.status === 'not-checked' ? 'not checked' : o.status}${o.message ? ` (${o.message})` : ''}`,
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
      ...(o.relation
        ? {
            relation: {
              ports: o.relation.ports,
              columns: o.relation.columns,
              rows: o.relation.rows,
              table: o.relation.cells,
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
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--json') json = true;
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
  const engine = createNodeEngine();
  try {
    const report = await checkProject(project, engine, only !== undefined ? { only } : {});
    console.log(json ? JSON.stringify(toJson(report, project), null, 2) : formatText(report, file));
    return report.ok ? 0 : 1;
  } finally {
    await engine.dispose();
  }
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
  console.error(USAGE);
  return command === undefined || command === '--help' || command === '-h' ? 0 : 2;
}

process.exitCode = await main(process.argv.slice(2));
