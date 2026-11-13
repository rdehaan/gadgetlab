// Check export (spec §1 principle 3, §9 "Reproducibility"): every check can
// be written out as standalone clingo programs, each with the exact clingo
// command line and the expected outcome, and re-run with native clingo.
//
// A property or contract may need several solver calls, so an export is a
// list of `.lp` files: one per call, in the order the check made them. Each
// file starts with a comment header:
//
//   % command:  clingo or2_iff.1.lp -n 0 --project
//   % expected: SATISFIABLE, 21 models
//   % model:    state(a,bb) state(b,bb) …
//
// For queries only SATISFIABLE or UNSATISFIABLE is expected, because the
// model clingo finds first may differ between clingo versions.
import type { AspEngine } from '@gadgetlab/engine/api';
import { checkProject, type CheckOptions, type ObjectReport } from './check';
import type { Project } from './model';
import type { SolverCall } from './relation';
import { statusLabel } from './status';
import { FORMAT_VERSION, VERSION } from './version';

export interface ExportedFile {
  /** File name, such as `or2_iff.1.lp`. */
  file: string;
  /** The program with its comment header. */
  text: string;
  /** The clingo command line that re-runs it from the file's directory. */
  command: string;
}

/** The clingo command line for one call, given the file it is saved in. */
export function clingoCommand(file: string, call: SolverCall): string {
  const consts = Object.entries(call.request.consts ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `-c ${k}=${v}`);
  if (call.exact) {
    const r = call.request;
    return [
      'clingo',
      file,
      ...consts,
      `-n ${r.models ?? 1}`,
      ...(r.project ? ['--project'] : []),
      ...(r.randomise ? ['--rand-freq=1', '--sign-def=rnd', `--seed=${r.randomise.seed}`] : []),
    ].join(' ');
  }
  const relation = call.request.project === true;
  return ['clingo', file, ...consts, relation ? '-n 0 --project' : '-n 1'].join(' ');
}

function expectation(call: SolverCall): string[] {
  const o = call.outcome;
  if (o.kind === 'relation') {
    const n = o.rows.length;
    return [
      `% expected: ${n ? 'SATISFIABLE' : 'UNSATISFIABLE'}, ${n} model${n === 1 ? '' : 's'}`,
      ...o.rows.map((r) => `% model:    ${r.join(' ')}`),
    ];
  }
  if (o.kind === 'query') return [`% expected: ${o.satisfiable ? 'SATISFIABLE' : 'UNSATISFIABLE'}`];
  return [`% expected: none (the call ended with status ${o.status} in GadgetLab)`];
}

/** Turns the solver calls of a checked object into `.lp` files. */
export function exportObject(o: ObjectReport, engineVersion: string): ExportedFile[] {
  const calls = o.calls ?? [];
  return calls.map((call, k) => {
    // `implement` statements are named `<stub> by <gadget>`: no spaces in file names
    const stem = o.name.replace(/[^A-Za-z0-9_.-]+/g, '_');
    const file = calls.length === 1 ? `${stem}.lp` : `${stem}.${k + 1}.lp`;
    const command = clingoCommand(file, call);
    const header = [
      `% GadgetLab check export: ${o.kind} ${o.name}, call ${k + 1} of ${calls.length}: ${call.label}`,
      `% result:   ${statusLabel(o.status)}${o.message ? ` (${o.message})` : ''}`,
      `% tool:     gadgetlab ${VERSION}, format ${FORMAT_VERSION}, ${engineVersion}`,
      ...(o.fingerprint ? [`% check:    ${o.fingerprint}`] : []),
      `% command:  ${command}`,
      ...expectation(call),
      '',
    ];
    return { file, command, text: header.join('\n') + '\n' + call.program.text };
  });
}

/** Checks one object and exports its solver calls. Throws if it has none. */
export async function exportCheck(
  project: Project,
  name: string,
  engine: AspEngine,
  opts: Omit<CheckOptions, 'only'> = {},
): Promise<{ object: ObjectReport; files: ExportedFile[] }> {
  const report = await checkProject(project, engine, { ...opts, only: name });
  const object = report.objects.find((o) => o.name === name);
  if (!object) throw new Error(`no check named \`${name}\``);
  const files = exportObject(object, engine.version);
  if (files.length === 0)
    throw new Error(
      `\`${name}\` has nothing to export: ${statusLabel(object.status)}${object.message ? ` (${object.message})` : ''}`,
    );
  return { object, files };
}
