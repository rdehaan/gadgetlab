// The standard library (milestone 15): every file `library/std/<name>.gdg` is a
// golden test with `library/std/<name>.expected.json`, like the examples; every
// problem in it has a reference, a test on the problem and at least four known
// answers, and every block name starts with the file's name.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import { checkProject, loadProject } from '../src/index';
import { diskLoader, libraryDir } from './helpers';

const engine = createNodePool();
afterAll(() => engine.dispose());

const dir = fileURLToPath(new URL('std/', libraryDir));
// generator files (M21, `gen_*`) hold only a generator block: test/generators.test.ts checks them
const names = readdirSync(dir)
  .filter((f) => f.endsWith('.gdg') && !f.startsWith('gen_'))
  .map((f) => f.slice(0, -4));

describe('the standard library', () => {
  it('has the problems of the plan', () => {
    for (const n of ['sat3', 'cnf', 'nae3', 'col3', 'vc', 'mcclique', 'gridtiling', 'x3c'])
      expect(names).toContain(n);
    expect(names.length).toBeGreaterThanOrEqual(15);
  });

  for (const name of names) {
    it(`std:${name} is complete and matches its golden file`, async () => {
      const project = await loadProject(`std:${name}`, diskLoader);
      const problems = project.blocks.filter(
        (b) => b.kind === 'problem' && b.file === project.files[0],
      );
      expect(problems.map((p) => p.name)).toContain(name);
      for (const b of project.blocks.filter((x) => x.file === project.files[0]))
        expect(b.name === name || b.name.startsWith(`${name}_`), b.name).toBe(true);
      for (const p of problems) {
        expect(
          p.subs.some((s) => s.name === 'reference'),
          `${p.name} has a reference`,
        ).toBe(true);
        const known = project.blocks.filter(
          (b) => b.kind === 'instance' && b.problem.name === p.name && b.expect,
        );
        expect(known.length, `${p.name} has four known answers`).toBeGreaterThanOrEqual(4);
        expect(
          project.blocks.some((b) => b.kind === 'test' && b.reduction.name === p.name),
          `${p.name} has a test on it`,
        ).toBe(true);
      }
      const golden = JSON.parse(readFileSync(`${dir}${name}.expected.json`, 'utf8')) as {
        statuses: Record<string, string>;
        relations: Record<string, string[]>;
        tests?: Record<string, unknown>;
      };
      const report = await checkProject(project, engine, { concurrency: engine.size });
      expect(report.diagnostics).toEqual([]);
      expect(Object.fromEntries(report.objects.map((o) => [o.name, o.status]))).toEqual(
        golden.statuses,
      );
      expect(
        Object.fromEntries(
          report.objects
            .filter((o) => o.relation)
            .map((o) => [o.name, o.relation!.rows.map((r) => r.join(' '))]),
        ),
      ).toEqual(golden.relations);
      expect(
        Object.fromEntries(
          report.objects.filter((o) => o.test).map((o) => [o.name, o.test!.summary]),
        ),
      ).toEqual(golden.tests ?? {});
      expect(report.ok).toBe(true);
    }, 300_000);
  }
});
