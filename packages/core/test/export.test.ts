// Check export (milestone 2 acceptance): an exported check reproduces with
// native clingo. Each exported file is run with its own command line, and the
// outcome is compared with the expectation in its header. The native part is
// skipped when no `clingo` binary is on the PATH; CI installs one.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  canonicalRows,
  exportCheck,
  parseProject,
  type ExportedFile,
  type Project,
} from '../src/index';
import { COL3, example } from './helpers';

const engine = createNodeEngine();
const tmp = mkdtempSync(join(tmpdir(), 'gadgetlab-export-'));
afterAll(async () => {
  await engine.dispose();
  rmSync(tmp, { recursive: true, force: true });
});

const native = spawnSync('clingo', ['--version'], { encoding: 'utf8' });
const hasClingo = native.status === 0;

const FIXTURE = readFileSync(new URL('./fixtures/or2_functional.gdg', import.meta.url), 'utf8');

/** Runs an exported file with native clingo and compares it with its header. */
function reproduce(f: ExportedFile, dir: string) {
  writeFileSync(join(dir, f.file), f.text);
  const [cmd, ...args] = f.command.split(' ');
  expect(cmd).toBe('clingo');
  const r = spawnSync(cmd!, [...args, '--outf=2'], { cwd: dir, encoding: 'utf8' });
  const out = JSON.parse(r.stdout) as {
    Result: string;
    Call?: { Witnesses?: { Value: string[] }[] }[];
  };
  const header = f.text.split('\n').filter((l) => l.startsWith('% '));
  const expected = header.find((l) => l.startsWith('% expected:'))!;
  const [result] = /(UN)?SATISFIABLE/.exec(expected)!;
  expect(out.Result, f.file).toBe(result);
  const models = header
    .filter((l) => l.startsWith('% model:'))
    .map((l) => l.slice('% model:'.length).trim().split(' ').filter(Boolean));
  if (/\d+ models?/.test(expected)) {
    const got = (out.Call ?? []).flatMap((c) => c.Witnesses ?? []).map((w) => w.Value);
    expect(canonicalRows(got), f.file).toEqual(models);
  }
}

async function exported(p: Project, name: string) {
  return exportCheck(p, name, engine);
}

const STUBS = readFileSync(new URL('fixtures/stub_workflow.gdg', import.meta.url), 'utf8');
const BUDGET = readFileSync(new URL('fixtures/budget.gdg', import.meta.url), 'utf8');

describe('check export', () => {
  it('writes one file per solver call, with the command and expected outcome', async () => {
    const { object, files } = await exported(example('sat3_to_col3'), 'or2_iff');
    expect(object.status).toBe('verified');
    expect(files.map((f) => f.file)).toEqual(['or2_iff.lp']);
    const f = files[0]!;
    expect(f.command).toBe('clingo or2_iff.lp -n 0 --project');
    const lines = f.text.split('\n');
    expect(lines[0]).toBe('% GadgetLab check export: property or2_iff, call 1 of 1: relation');
    expect(lines[1]).toBe('% result:   Verified');
    expect(lines[2]).toMatch(
      /^% tool: {5}gadgetlab \d+\.\d+\.\d+, format 1, clingo-wasm 0\.6\.0 \/ clingo 5\.8\.1$/,
    );
    expect(lines[3]).toMatch(/^% check: {4}sha256:[0-9a-f]{64}$/);
    expect(lines[5]).toBe('% expected: SATISFIABLE, 21 models');
    expect(f.text).toContain('#show state/2.');
  });

  it('exports the queries of a property and the two sides of a contract', async () => {
    const p = parseProject(
      COL3 +
        `gadget g : col3 { params { w = 2. } ports { t. f. base. }
           facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). node(v(1..w)). } }
         property q on g for w in 1..2 { forall C in color: sat(col(v(w),C), col(t,C)) & !sat(col(t,C), col(f,C)). }`,
    );
    const q = await exported(p, 'q');
    expect(q.object.status).toBe('verified');
    // per binding: the relation, then 3 + 3 queries
    expect(q.files).toHaveLength(14);
    expect(q.files[0]!.command).toBe('clingo q.1.lp -c w=1 -n 0 --project');
    expect(q.files[1]!.command).toBe('clingo q.2.lp -c w=1 -n 1');
    expect(q.files[1]!.text).toContain('% expected: SATISFIABLE');
    expect(q.files.some((f) => f.text.includes('% expected: UNSATISFIABLE'))).toBe(true);

    const c = await exported(parseProject(FIXTURE), 'or2_functional');
    expect(c.object.status).toBe('refuted');
    expect(c.files.map((f) => f.text.split('\n')[5])).toEqual([
      '% expected: SATISFIABLE, 6 models',
      '% expected: SATISFIABLE, 4 models',
    ]);
  });

  it('refuses objects without solver calls', async () => {
    await expect(exported(example('sat3_to_col3'), 'sat3_to_col3')).rejects.toThrow(
      /nothing to export: ok/,
    );
  });

  it('exports a test as its generator call and the calls of one instance', async () => {
    const { object, files } = await exported(parseProject(BUDGET), 'all');
    expect(object.status).toBe('tested');
    expect(files[0]!.command).toBe('clingo all.1.lp -n 1000 --project');
    expect(files[0]!.text).toContain('call 1 of ' + files.length + ': instance generator');
    expect(files[1]!.text).toContain('instance 1: decide the source instance');
    // witness draws are seeded, and the command line says so
    expect(files[1]!.command).toBe(
      'clingo all.2.lp -n 20 --project --rand-freq=1 --sign-def=rnd --seed=0',
    );
    expect(files.length).toBeGreaterThan(8);
  });

  it.runIf(process.env.CI)('has native clingo in CI, so the next test is not skipped', () => {
    expect(hasClingo).toBe(true);
  });

  it.skipIf(!hasClingo)('reproduces with native clingo (milestone 2 acceptance)', async () => {
    const cases: [Project, string][] = [
      [example('sat3_to_col3'), 'or2'],
      [example('sat3_to_col3'), 'varg_bool'],
      [example('sat3_to_col3'), 'or2_iff'],
      [example('sat3_to_col3'), 'or2_spec'],
      [parseProject(FIXTURE), 'or2_functional'],
      // milestone 5: abstract and flattened programs, stubs and implement
      [example('sat3_to_col3'), 'clause3'],
      [example('sat3_to_col3'), 'clause3_iff'],
      [parseProject(STUBS), 'clause3s_iff'],
      [parseProject(STUBS), 'or2s by or2'],
      // milestone 6: the generator of a test, and the pipeline of one instance
      // (decisions on both sides, ground rules, the four witness maps)
      [parseProject(BUDGET), 'all'],
      [parseProject(BUDGET), 'named'],
      [
        parseProject(
          COL3 +
            `gadget g : col3 { params { w = 2. } ports { t. f. base. }
               facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). node(v(1..w)). } }
             property q on g for w in 1..2 { assuming { :- state(t,ff). }
               forall C in color: sat(col(v(w),C), col(t,C)) & forced(not col(t,C), not col(f,C)). }`,
        ),
        'q',
      ],
    ];
    let n = 0;
    for (const [p, name] of cases) {
      const { files } = await exported(p, name);
      for (const f of files) {
        reproduce(f, tmp);
        n++;
      }
    }
    expect(n).toBeGreaterThan(20);
  });
});
