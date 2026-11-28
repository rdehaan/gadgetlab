// LaTeX and TikZ exports in the app (M18): a figure and table of the active
// gadget or instance, with the canvas's layout and a painted witness, and the
// summary of what was checked, from the current results. The LaTeX is core's
// (`projectTex`, `lemmaSummaryTex`); this file only gathers what the app knows.
import {
  lemmaSummaryTex,
  projectTex,
  propertyFormulas,
  type CheckReport,
  type ObjectReport,
  type Point,
} from '@gadgetlab/core';
import { useCanvas } from './canvas/state';
import { download, engineFor, log, useWb } from './store';

/** The current, definite reports of the project. */
function currentReports(): ObjectReport[] {
  return useWb
    .getState()
    .snap.objects.filter((o) => o.current && o.report)
    .map((o) => o.report!);
}

/** Downloads `<name>.tex`: the block's figure, and its relation table if computed. */
export async function exportBlockTex(name: string): Promise<boolean> {
  const { project } = useWb.getState();
  const canvas = useCanvas.getState();
  const auto = canvas.auto[name];
  const positions = new Map<string, ReadonlyMap<string, Point>>(
    auto ? [[name, new Map(Object.entries(auto))]] : [],
  );
  const witnesses = new Map<string, string[]>(
    canvas.painted?.block === name ? [[name, canvas.painted.atoms]] : [],
  );
  const report: CheckReport = { diagnostics: [], objects: currentReports(), ok: true };
  const files = await projectTex(project, report, engineFor('explicit'), {
    names: [name],
    positions,
    witnesses,
  });
  const file = files.find((f) => f.file !== 'summary.tex' && f.file !== 'writeup.tex');
  if (!file) {
    log(`Nothing to export for ${name}: it has no figure or relation yet`, 'error');
    return false;
  }
  download(file.file, file.text, 'application/x-tex');
  log(`Downloaded ${file.file}`);
  return true;
}

/** Downloads `summary.tex`: what was checked, and how, from the current results. */
export function exportSummaryTex(): void {
  const { project } = useWb.getState();
  download(
    'summary.tex',
    lemmaSummaryTex(currentReports(), { formulas: propertyFormulas(project.blocks) }),
    'application/x-tex',
  );
  log('Downloaded summary.tex');
}
