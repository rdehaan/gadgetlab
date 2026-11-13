import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  blockAt,
  checkProject,
  completions,
  freezeContract,
  ioView,
  outline,
  parseProject,
  relationView,
  type RelationTable,
} from '../src/index';
import { exampleText } from './helpers';

const TEXT = exampleText('sat3_to_col3');
const project = () => parseProject(TEXT, 'p.gdg');

describe('outline', () => {
  it('nests properties and contracts under their gadget', () => {
    const groups = outline(project());
    expect(groups.map((g) => g.label)).toEqual(['Problems', 'Gadgets', 'Reductions', 'Tests']);
    const gadgets = groups.find((g) => g.label === 'Gadgets')!.items;
    expect(gadgets.map((g) => `${g.name}:${g.kind}`)).toEqual([
      'palette:gadget',
      'varg:gadget',
      'or2:gadget',
      'clause3:composite',
    ]);
    expect(gadgets.find((g) => g.name === 'or2')!.children.map((c) => c.name)).toEqual([
      'or2_iff',
      'or2_spec',
    ]);
  });

  it('keeps claims on unknown gadgets visible', () => {
    const p = parseProject(TEXT + '\nproperty lost on nothing { 1 = 1. }\n', 'p.gdg');
    expect(outline(p).find((g) => g.label === 'Claims')!.items[0]!.name).toBe('lost');
  });

  it('finds the block under an offset', () => {
    const p = project();
    const at = TEXT.indexOf('edge(x,y)');
    expect(blockAt(p, 'p.gdg', at)!.name).toBe('or2');
    expect(blockAt(p, 'p.gdg', 0)).toBeUndefined();
    expect(blockAt(p, 'other.gdg', at)).toBeUndefined();
  });
});

describe('completions', () => {
  const labels = (offset: number) => completions(project(), 'p.gdg', offset).map((c) => c.label);

  it('offers block keywords at the top level', () => {
    expect(labels(0)).toEqual(expect.arrayContaining(['problem', 'gadget', 'property', 'include']));
  });

  it('offers signature predicates and ports in facts', () => {
    const l = labels(TEXT.indexOf('edge(x,y)'));
    expect(l).toEqual(expect.arrayContaining(['node', 'edge', 'col', 'color', 'out', 'a', 'port']));
    expect(l).not.toContain('place');
  });

  it('offers gadget names in parts', () => {
    expect(labels(TEXT.indexOf('place(or2, o1)'))).toEqual(
      expect.arrayContaining(['or2', 'varg', 'place', 'glue', 'expose']),
    );
  });

  it('offers sub-blocks between sub-blocks, and formula words in a property', () => {
    const inGadget = TEXT.indexOf('ports { a. b. out');
    expect(labels(inGadget)).toEqual(
      expect.arrayContaining(['ports', 'facts', 'observe', 'layout']),
    );
    const inFormula = TEXT.indexOf('sat(state(a,A)');
    expect(labels(inFormula)).toEqual(
      expect.arrayContaining(['forall', 'sat', 'forced', 'out', 'assuming']),
    );
  });
});

const TABLE: RelationTable = {
  columns: [
    { kind: 'state', key: 'a' },
    { kind: 'state', key: 'out' },
    { kind: 'summary', key: 'cost' },
  ],
  cells: [
    [['ff'], ['ff'], ['1']],
    [['ff'], ['tt'], ['2']],
    [['tt'], ['tt'], ['2']],
    [['tt'], ['tt'], ['3']],
    [[], ['ff'], []],
  ],
};

describe('relation views', () => {
  it('shows every row by default', () => {
    const v = relationView(TABLE);
    expect(v.columns.map((c) => c.id)).toEqual(['state:a', 'state:out', 'summary:cost']);
    expect(v.rows).toHaveLength(5);
    expect(v.rows[4]).toEqual(['', 'ff', '']);
  });

  it('projects onto visible columns and merges duplicates', () => {
    const v = relationView(TABLE, { hidden: new Set(['summary:cost']) });
    expect(v.rows).toEqual([
      ['ff', 'ff'],
      ['ff', 'tt'],
      ['tt', 'tt'],
      ['', 'ff'],
    ]);
    expect(v.total).toBe(5);
  });

  it('filters rows by a cell value, also on hidden columns', () => {
    const v = relationView(TABLE, {
      hidden: new Set(['summary:cost']),
      filters: new Map([['summary:cost', '2']]),
    });
    expect(v.rows).toEqual([
      ['ff', 'tt'],
      ['tt', 'tt'],
    ]);
  });

  it('groups achievable outputs per input combination', () => {
    const io = ioView(TABLE, ['state:a'], { hidden: new Set(['summary:cost']) });
    expect(io.inputs.map((c) => c.key)).toEqual(['a']);
    expect(io.outputs.map((c) => c.key)).toEqual(['out']);
    expect(io.groups).toEqual([
      { inputs: ['ff'], outputs: [['ff', 'tt']] },
      { inputs: ['tt'], outputs: [['tt']] },
      { inputs: [''], outputs: [['ff']] },
    ]);
  });
});

describe('freeze as contract', () => {
  const engine = createNodeEngine();
  afterAll(() => engine.dispose());

  it('writes a table contract that holds, and breaks when the gadget changes', async () => {
    const p = project();
    const before = await checkProject(p, engine, { only: 'or2' });
    const rel = before.objects[0]!.relation!;
    const frozen = freezeContract(p, 'or2', rel);
    expect(frozen.name).toBe('or2_frozen');
    expect(frozen.text).toContain('contract or2_frozen on or2 exact {');
    const text = TEXT.slice(0, frozen.offset) + '\n\n' + frozen.text + TEXT.slice(frozen.offset);
    const fresh = parseProject(text, 'p.gdg');
    expect(fresh.diagnostics).toEqual([]);
    const ok = await checkProject(fresh, engine, { only: 'or2_frozen' });
    expect(ok.objects[0]!.status).toBe('verified');
    expect(ok.objects[0]!.contract!.realised).toBe(21);

    const broken = parseProject(text.replace('edge(x,y). ', ''), 'p.gdg');
    const bad = await checkProject(broken, engine, { only: 'or2_frozen' });
    expect(bad.objects[0]!.status).toBe('refuted');
  });

  it('picks a free name and writes empty relations', () => {
    const p = parseProject(TEXT + '\ncontract or2_frozen on or2 exact { table { } }\n', 'p.gdg');
    const f = freezeContract(p, 'or2', { ports: [], rows: [] });
    expect(f.name).toBe('or2_frozen_2');
    expect(f.text).toContain('table { }');
    const g = freezeContract(p, 'or2', { ports: [], rows: [[]] });
    expect(g.text).toContain('    empty.');
  });
});
