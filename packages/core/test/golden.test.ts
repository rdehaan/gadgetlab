// The example projects are golden tests (spec §12): each `examples/<name>.gdg`
// has `examples/<name>.expected.json` with its relation tables and statuses.
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import { checkProject, loadProject } from '../src/index';
import { examplesDir } from './helpers';

interface Golden {
  /** Status of every checked object, by name. */
  statuses: Record<string, string>;
  /** Relation rows (atoms joined by spaces) of every gadget whose relation is computed. */
  relations: Record<string, string[]>;
  /** For composites: the rows of each side that was computed. */
  sides?: Record<string, Record<string, string[]>>;
  /** For tests: the summary of the run (instances, answers, failures, witness-map checks). */
  tests?: Record<string, unknown>;
}

// a pool, so that the tests of an example fan out over several engines
const engine = createNodePool();
afterAll(() => engine.dispose());

const dir = fileURLToPath(examplesDir);
const names = readdirSync(dir)
  .filter((f) => f.endsWith('.gdg'))
  .map((f) => f.slice(0, -4));

describe('golden examples', () => {
  it('there is at least one example', () => {
    expect(names).toContain('sat3_to_col3');
  });

  for (const name of names) {
    it(`${name} matches ${name}.expected.json`, async () => {
      const golden = JSON.parse(readFileSync(`${dir}${name}.expected.json`, 'utf8')) as Golden;
      const project = await loadProject(`${dir}${name}.gdg`, (p) => readFile(p, 'utf8'));
      const report = await checkProject(project, engine, { concurrency: engine.size });
      expect(report.diagnostics).toEqual([]);
      expect(Object.fromEntries(report.objects.map((o) => [o.name, o.status]))).toEqual(
        golden.statuses,
      );
      const relations = Object.fromEntries(
        report.objects
          .filter((o) => o.relation)
          .map((o) => [o.name, o.relation!.rows.map((r) => r.join(' '))]),
      );
      expect(relations).toEqual(golden.relations);
      const sides = Object.fromEntries(
        report.objects
          .filter((o) => o.sides)
          .map((o) => [
            o.name,
            Object.fromEntries(
              Object.entries(o.sides!).map(([k, v]) => [k, v.rows.map((r) => r.join(' '))]),
            ),
          ]),
      );
      expect(sides).toEqual(golden.sides ?? {});
      const tests = Object.fromEntries(
        report.objects.filter((o) => o.test).map((o) => [o.name, o.test!.summary]),
      );
      expect(tests).toEqual(golden.tests ?? {});
      expect(report.ok).toBe(true);
    }, 600_000);
  }
});
