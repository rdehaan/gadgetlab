// The gallery and its tours (spec §8, "First-run experience"): the metadata is
// valid, covers every example, and every tour step really does what it says.
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  applyChanges,
  checkProject,
  GalleryError,
  loadProject,
  parseGallery,
  tourEdit,
  tourStepDone,
  tourUnknownBlocks,
  type ObjectReport,
  type TourStep,
} from '../src/index';
import { diskLoader, examplesDir } from './helpers';

const dir = fileURLToPath(examplesDir);
const gallery = parseGallery(JSON.parse(readFileSync(`${dir}gallery.json`, 'utf8')));
const engine = createNodePool();
afterAll(() => engine.dispose());

describe('parseGallery', () => {
  const entry = {
    file: 'a.gdg',
    title: 'A',
    blurb: 'B',
    features: [],
    tour: [{ title: 't', text: 'x' }],
  };
  it('accepts a minimal entry', () => {
    expect(parseGallery([entry])).toEqual([entry]);
  });
  it('takes an example without a tour: one to play with', () => {
    const { tour: _, ...bare } = entry;
    expect(parseGallery([bare])).toEqual([{ ...bare, tour: [] }]);
    expect(parseGallery([{ ...entry, tour: [] }])).toEqual([{ ...entry, tour: [] }]);
  });
  it('rejects malformed data with the place of the error', () => {
    expect(() => parseGallery({})).toThrow(GalleryError);
    expect(() => parseGallery([entry, entry])).toThrow(/listed twice/);
    expect(() => parseGallery([{ ...entry, extra: 1 }])).toThrow(/unknown key `extra`/);
    expect(() => parseGallery([{ ...entry, tour: {} }])).toThrow(/list of steps/);
    const step = (s: object) => [{ ...entry, tour: [{ title: 't', text: 'x', ...s }] }];
    expect(() => parseGallery(step({ anchor: 'moon' }))).toThrow(/a\.gdg, step 1\.anchor/);
    expect(() => parseGallery(step({ done: { status: { g: 'fine' } } }))).toThrow(/unknown status/);
    expect(() => parseGallery(step({ done: {} }))).toThrow(/empty condition/);
    expect(() => parseGallery(step({ done: { rows: { g: -1 } } }))).toThrow(/row count/);
    expect(() => parseGallery(step({ edit: { find: '', replace: '' } }))).toThrow(/edit\.find/);
  });
});

describe('tourStepDone and tourEdit', () => {
  const rel = (n: number) => ({ rows: Array.from({ length: n }, () => []) });
  const s: TourStep = {
    title: 't',
    text: 'x',
    done: { status: { p: 'verified' }, rows: { g: 2 } },
  };
  it('needs every part of the condition, on current results', () => {
    const p = { name: 'p', status: 'verified' as const };
    expect(tourStepDone(s, [p, { name: 'g', status: 'ok', relation: rel(2) }])).toBe(true);
    expect(tourStepDone(s, [p, { name: 'g', status: 'ok', relation: rel(3) }])).toBe(false);
    expect(
      tourStepDone(s, [p, { name: 'g', status: 'stale', relation: rel(2), current: false }]),
    ).toBe(false);
    expect(tourStepDone(s, [{ name: 'g', status: 'ok', relation: rel(2) }])).toBe(false);
    expect(tourStepDone({ title: 't', text: 'x' }, [])).toBe(false);
    const not: TourStep = { title: 't', text: 'x', done: { rowsNot: { g: 2 } } };
    expect(tourStepDone(not, [{ name: 'g', status: 'ok', relation: rel(3) }])).toBe(true);
    expect(tourStepDone(not, [{ name: 'g', status: 'ok', relation: rel(2) }])).toBe(false);
    expect(tourStepDone(not, [{ name: 'g', status: 'error' }])).toBe(false);
  });
  it('an edit applies only where its text occurs exactly once', () => {
    const e: TourStep = { title: 't', text: 'x', edit: { find: 'ab', replace: 'c' } };
    expect(tourEdit(e, 'xabx')).toEqual({ from: 1, to: 3, insert: 'c' });
    expect(tourEdit(e, 'xx')).toMatchObject({ error: /no longer there/ });
    expect(tourEdit(e, 'abab')).toMatchObject({ error: /more than once/ });
    expect(tourEdit({ title: 't', text: 'x' }, 'ab')).toMatchObject({ error: /no edit/ });
  });
});

describe('the gallery', () => {
  it('lists exactly the example files, each with a golden file', () => {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.gdg'))
      .sort();
    expect(gallery.map((g) => g.file).sort()).toEqual(files);
    for (const g of gallery) {
      expect(readdirSync(dir)).toContain(g.file.replace(/\.gdg$/, '.expected.json'));
    }
  });

  for (const g of gallery) {
    it(`the tour of ${g.file} works as written`, async () => {
      const path = `${dir}${g.file}`;
      let text = await readFile(path, 'utf8');
      const original = text;
      const load = () =>
        loadProject(path, (p) => (p === path ? Promise.resolve(text) : diskLoader(p)));
      expect(tourUnknownBlocks(g.tour, await load())).toEqual([]);
      let objects: ObjectReport[] | undefined;
      let checkedTests = false;
      for (const [k, s] of g.tour.entries()) {
        const where = `step ${k + 1} (${s.title})`;
        const before = objects && tourStepDone(s, objects);
        if (s.edit) {
          const change = tourEdit(s, text);
          if ('error' in change) throw new Error(`${where}: ${change.error}`);
          text = applyChanges(text, [change]);
          objects = undefined;
          // a step with an edit must not be done before the edit is made
          expect(before, `${where} is already done before its edit`).not.toBe(true);
        }
        if (!s.done) continue;
        const project = await load();
        const kinds = Object.keys(s.done.status ?? {}).map((n) => project.byName.get(n)?.kind);
        const tests = kinds.includes('test');
        if (!objects || (tests && !checkedTests)) {
          const report = await checkProject(project, engine, { concurrency: engine.size, tests });
          objects = report.objects;
          checkedTests = tests;
        }
        expect(tourStepDone(s, objects), `${where} is not done`).toBe(true);
      }
      // a tour leaves the project as it found it
      expect(text).toBe(original);
    }, 600_000);
  }
});
