// The library browser's data (milestone 15) and the edit that includes a library file.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  addIncludeChange,
  applyChanges,
  libraryEntries,
  libraryEntry,
  LIBRARY_AREAS,
  matchesLibrary,
  resolveInclude,
  stdLibraryFile,
} from '../src/index';
import { libraryDir } from './helpers';

const dir = fileURLToPath(new URL('std/', libraryDir));
const files = new Map(
  readdirSync(dir)
    .filter((f) => f.endsWith('.gdg'))
    .map((f) => [`std:${f.slice(0, -4)}`, readFileSync(dir + f, 'utf8')]),
);

describe('std includes', () => {
  it('resolve to themselves, and name a file of the library', () => {
    expect(resolveInclude('p/main.gdg', 'std:sat3')).toBe('std:sat3');
    expect(stdLibraryFile('std:sat3')).toBe('std/sat3.gdg');
    expect(() => stdLibraryFile('std:../x')).toThrow(/not a library name/);
    expect(() => resolveInclude('std:col3', 'lib.gdg')).toThrow(/by `std:<name>`/);
  });
});

describe('library entries', () => {
  it('cover every file, in the order of the areas', () => {
    const entries = libraryEntries(files);
    expect(entries.map((e) => e.name).sort()).toEqual(
      [...files.keys()].map((k) => k.slice(4)).sort(),
    );
    expect(entries.map((e) => e.name)).toEqual(
      LIBRARY_AREAS.flatMap((a) => a.problems).filter((n) => files.has(`std:${n}`)),
    );
    expect(entries.every((e) => e.area !== 'Other')).toBe(true);
  });

  it('describe a problem: summary, signature, an instance, gadgets', () => {
    const e = libraryEntry('std:col3', files.get('std:col3')!);
    expect(e.summary).toMatch(/^3-colouring: can the nodes/);
    expect(e.instance).toBe('node(elem). edge(elem, elem).');
    expect(e.witness).toBe('col(elem, color).');
    expect(e.features).toEqual(['reference', 'observe']);
    expect(e.example).toMatchObject({ name: 'col3_triangle', answer: '6 solutions' });
    expect(e.gadgets.map((g) => g.name)).toEqual([
      'col3_palette',
      'col3_varg',
      'col3_or2',
      'col3_clause3',
    ]);
    expect(e.knownAnswers).toBeGreaterThanOrEqual(4);
    expect(libraryEntry('std:qcnf2', files.get('std:qcnf2')!).features).toContain('quantified');
  });

  it('are searched by name, area and signature', () => {
    const entries = libraryEntries(files);
    expect(entries.filter((e) => matchesLibrary(e, 'edge(')).length).toBeGreaterThan(3);
    expect(entries.filter((e) => matchesLibrary(e, 'Parameterised')).map((e) => e.name)).toEqual([
      'mcclique',
      'gridtiling',
    ]);
  });
});

describe('the guide page', () => {
  it('lists every library file', () => {
    const page = readFileSync(new URL('../../../help/guide/library.md', import.meta.url), 'utf8');
    for (const target of files.keys()) expect(page, target).toContain(`\`${target}\``);
  });
});

describe('adding an include', () => {
  it('goes after the last include, else after the version line, and only once', () => {
    const a = 'gadgetlab 1\n\nproblem p { }\n';
    const ca = addIncludeChange(a, 'std:sat3')!;
    expect(applyChanges(a, [ca])).toBe('gadgetlab 1\ninclude "std:sat3".\n\nproblem p { }\n');
    const b = 'gadgetlab 1\ninclude "std:sat3".\nproblem p { }\n';
    expect(applyChanges(b, [addIncludeChange(b, 'std:col3')!])).toBe(
      'gadgetlab 1\ninclude "std:sat3".\ninclude "std:col3".\nproblem p { }\n',
    );
    expect(addIncludeChange(b, 'std:sat3')).toBeUndefined();
    expect(applyChanges('gadgetlab 1', [addIncludeChange('gadgetlab 1', 'std:x')!])).toBe(
      'gadgetlab 1\ninclude "std:x".\n',
    );
  });
});
