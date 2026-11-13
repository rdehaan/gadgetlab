import { describe, expect, it } from 'vitest';
import {
  applyChanges,
  exportFragment,
  FragmentError,
  importFragment,
  lint,
  parseProject,
} from '../src/index';
import { COL3, example, exampleText } from './helpers';

const errors = (text: string) => {
  const p = parseProject(text);
  return [...p.diagnostics, ...lint(p)].filter((d) => d.severity === 'error');
};

describe('exportFragment', () => {
  it('writes a gadget with its properties and contracts, and the comment above it', () => {
    const f = exportFragment(example('sat3_to_col3'), 'or2');
    expect(f.fileName).toBe('or2.gdg');
    expect(f.blocks).toEqual(['or2', 'or2_iff', 'or2_spec']);
    expect(f.text.startsWith('gadgetlab 1\n\n')).toBe(true);
    const p = parseProject(f.text);
    expect(p.blocks.map((b) => `${b.kind} ${b.name}`)).toEqual([
      'gadget or2',
      'property or2_iff',
      'contract or2_spec',
    ]);
    expect(p.diagnostics).toEqual([]);
  });

  it('writes a problem alone, and refuses other kinds and unknown names', () => {
    const project = example('sat3_to_col3');
    const f = exportFragment(project, 'col3');
    expect(parseProject(f.text).blocks.map((b) => b.name)).toEqual(['col3']);
    expect(() => exportFragment(project, 'small')).toThrow(FragmentError);
    expect(() => exportFragment(project, 'or2_iff')).toThrow(
      /only problems, instances and gadgets/,
    );
    expect(() => exportFragment(project, 'nope')).toThrow(/no block named/);
  });

  it('takes the comment lines directly above the block along', () => {
    const text = `${COL3}\n% not this one\n\n% the fork\n% of two nodes\ngadget fork : col3 {\n  facts { node(a). }\n}\n`;
    const f = exportFragment(parseProject(text), 'fork');
    expect(f.text).toBe(
      'gadgetlab 1\n\n% the fork\n% of two nodes\ngadget fork : col3 {\n  facts { node(a). }\n}\n',
    );
  });
});

describe('importFragment', () => {
  const fragment = exportFragment(example('sat3_to_col3'), 'or2').text;

  it('appends the blocks to the root file as one change', () => {
    const text = `${COL3}\ngadget palette : col3 {\n  facts { node(t;f;base). edge(t,f). edge(t,base). edge(f,base). }\n  ports { t. f. base. }\n}\n`;
    const r = importFragment(parseProject(text), fragment);
    if ('clashes' in r) throw new Error('unexpected clash');
    expect(r.added).toEqual(['or2', 'or2_iff', 'or2_spec']);
    expect(r.change.from).toBe(text.length);
    const out = applyChanges(text, [r.change]);
    expect(out.startsWith(text)).toBe(true);
    expect(errors(out)).toEqual([]);
    expect(parseProject(out).blocks.map((b) => b.name)).toEqual([
      'col3',
      'palette',
      'or2',
      'or2_iff',
      'or2_spec',
    ]);
  });

  it('reports every clash with a free suggestion, and changes nothing', () => {
    const project = example('sat3_to_col3');
    const r = importFragment(project, fragment);
    expect(r).toEqual({
      clashes: [
        { name: 'or2', kind: 'gadget', suggestion: 'or2_1' },
        { name: 'or2_iff', kind: 'property', suggestion: 'or2_iff_1' },
        { name: 'or2_spec', kind: 'contract', suggestion: 'or2_spec_1' },
      ],
    });
  });

  it('renames a block and the references to it in the fragment', () => {
    const text = exampleText('sat3_to_col3');
    const r = importFragment(parseProject(text), fragment, {
      or2: 'or2_b',
      or2_iff: 'or2_b_iff',
      or2_spec: null,
    });
    if ('clashes' in r) throw new Error('unexpected clash');
    expect(r.added).toEqual(['or2_b', 'or2_b_iff']);
    expect(r.skipped).toEqual(['or2_spec']);
    const out = applyChanges(text, [r.change]);
    expect(r.change.insert).toContain('gadget or2_b : col3');
    expect(r.change.insert).toContain('property or2_b_iff on or2_b');
    expect(errors(out)).toEqual([]);
  });

  it('skipping a gadget skips the blocks on it', () => {
    const project = example('sat3_to_col3');
    const r = importFragment(project, fragment, { or2: null });
    if ('clashes' in r) throw new Error('unexpected clash');
    expect(r.added).toEqual([]);
    expect(r.skipped).toEqual(['or2', 'or2_iff', 'or2_spec']);
    expect(r.change.insert).toBe('');
  });

  it('a new name that is itself taken is still a clash', () => {
    const r = importFragment(example('sat3_to_col3'), fragment, {
      or2: 'varg',
      or2_iff: null,
      or2_spec: null,
    });
    expect(r).toMatchObject({ clashes: [{ name: 'or2', kind: 'gadget' }] });
  });

  it('rejects a fragment that does not parse, has includes, or is empty, and bad names', () => {
    const project = example('sat3_to_col3');
    expect(() => importFragment(project, 'gadget x : col3 {')).toThrow(FragmentError);
    expect(() => importFragment(project, 'gadgetlab 1\ninclude "a.gdg".\n')).toThrow(/include/);
    expect(() => importFragment(project, 'gadgetlab 1\n')).toThrow(/no blocks/);
    expect(() => importFragment(project, fragment, { or2: 'Or 2' })).toThrow(/not a block name/);
  });
});
