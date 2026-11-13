// GadgetLab core. Milestone 0 only fixes the package boundary: core receives an
// AspEngine by injection and never imports clingo (spec §9). The language, lint,
// assembly and checks arrive from milestone 1 onwards.
import type { AspEngine, SolveResult } from '@gadgetlab/engine/api';

/** The project file format version this build reads (spec §3). */
export const FORMAT_VERSION = 1;

/** The app version; kept in step with the release tag. */
export const VERSION = '0.0.0';

/** Placeholder check used by the boundary test: is the program satisfiable? */
export async function isSatisfiable(engine: AspEngine, program: string): Promise<SolveResult['status']> {
  const r = await engine.solve({ program, models: 1 });
  return r.status;
}
