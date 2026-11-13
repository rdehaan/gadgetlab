// Contract checks (spec §4) with the real solver.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import { checkContract, getBlock, parseProject, type Project } from '../src/index';
import { COL3, example } from './helpers';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

const FIXTURE = readFileSync(new URL('./fixtures/or2_functional.gdg', import.meta.url), 'utf8');

const PALETTE = `gadget palette : col3 {
  ports { t. f. base. }
  facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). }
}
`;

function project(text: string): Project {
  const p = parseProject(text);
  expect(p.diagnostics).toEqual([]);
  return p;
}

const check = (p: Project, name: string) =>
  checkContract(p, getBlock(p, name, 'contract')!, engine);

describe('contracts (milestone 2 acceptance)', () => {
  it('or2_spec of spec §4 holds exactly', async () => {
    const r = await check(example('sat3_to_col3'), 'or2_spec');
    expect(r.status).toBe('verified');
    expect(r.realised!.rows).toHaveLength(6);
    expect(r.diff).toEqual({ notAllowed: [], notRealisable: [] });
  });

  it('a functional-OR exact contract on or2 is Refuted with a two-row diff', async () => {
    const r = await check(project(FIXTURE), 'or2_functional');
    expect(r.status).toBe('refuted');
    expect(r.diff).toEqual({
      notAllowed: [
        [
          'state(a,ff)',
          'state(b,tt)',
          'state(base,bb)',
          'state(f,ff)',
          'state(out,ff)',
          'state(t,tt)',
        ],
        [
          'state(a,tt)',
          'state(b,ff)',
          'state(base,bb)',
          'state(f,ff)',
          'state(out,ff)',
          'state(t,tt)',
        ],
      ],
      notRealisable: [],
    });
  });

  it('checks sound and complete modes in their own direction', async () => {
    const sound = project(FIXTURE.replace('or2 exact', 'or2 sound'));
    expect((await check(sound, 'or2_functional')).status).toBe('refuted');
    const complete = project(FIXTURE.replace('or2 exact', 'or2 complete'));
    const r = await check(complete, 'or2_functional');
    expect(r.status).toBe('verified');
    expect(r.diff!.notAllowed).toHaveLength(2); // reported, but allowed by the mode
  });
});

describe('table contracts', () => {
  const table = (mode: string, body: string, assuming = '') =>
    project(`${COL3}${PALETTE}contract c on palette ${mode} { ${assuming} table { ${body} } }`);

  it('compare a written table with the relation', async () => {
    expect(
      (await check(table('exact', 'state(t,tt) state(f,ff)\n  state(base,bb).'), 'c')).status,
    ).toBe('verified');
    const r = await check(table('exact', 'state(t,tt) state(f,ff).'), 'c');
    expect(r.status).toBe('refuted');
    expect(r.diff).toEqual({
      notAllowed: [['state(base,bb)', 'state(f,ff)', 'state(t,tt)']],
      notRealisable: [['state(f,ff)', 'state(t,tt)']],
    });
  });

  it('handle `empty.` and the empty table', async () => {
    const e = await check(table('sound', 'empty.'), 'c');
    expect(e.allowed!.rows).toEqual([[]]);
    expect(e.status).toBe('refuted');
    const none = await check(table('complete', ''), 'c');
    expect(none.allowed!.rows).toEqual([]);
    expect(none.status).toBe('verified');
  });

  it('are filtered by assuming, as specs are', async () => {
    const r = await check(
      table(
        'exact',
        'state(t,tt) state(f,ff) state(base,bb).  state(t,ff) state(f,ff) state(base,bb).',
        'assuming { :- state(t,ff). }',
      ),
      'c',
    );
    expect(r.status).toBe('verified');
    expect(r.allowed!.rows).toHaveLength(1);
  });

  it('reject rows that are not interface atoms', () => {
    const bad = (body: string) =>
      parseProject(
        `${COL3}${PALETTE}contract c on palette exact { table { ${body} } }`,
      ).diagnostics.map((d) => d.message);
    expect(bad('state(t,tt) col(t,r).')[0]).toMatch(/`col\(t,r\)` is not an interface atom/);
    expect(bad('state(t).')[0]).toMatch(/not an interface atom/);
    expect(bad('state(t,X).')[0]).toMatch(/expected ground interface atoms/);
    expect(bad('state(t,tt). state(t,tt).')[0]).toMatch(/listed twice/);
    expect(bad('empty. empty.')[0]).toMatch(/listed twice/);
    expect(bad('state(t,tt) % a comment\n state(f,ff).')).toEqual([]);
  });

  it('define a stub: its exact contract is its relation, not a claim about it', async () => {
    const p = project(`${COL3}gadget s : col3 stub { ports { t. } }
contract c on s exact { table { state(t,tt). } }`);
    expect((await check(p, 'c')).status).toBe('ok');
  });

  it('on a stub are checked against its contract, taken on trust', async () => {
    const p = project(`${COL3}gadget s : col3 stub { ports { t. } }
contract c on s exact { table { state(t,tt). } }
contract d on s sound { table { state(t,tt). state(t,ff). } }
contract e on s complete { table { state(t,ff). } }`);
    expect((await check(p, 'd')).status).toBe('verified-assuming-stubs');
    expect((await check(p, 'e')).status).toBe('refuted');
  });
});
