// Composition (spec §5): parts, flattening, abstract evaluation, the
// refinement check, stubs and `implement`, and status propagation.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeEngine } from '@gadgetlab/engine/node';
import {
  checkFingerprint,
  checkProject,
  ComposeError,
  composeContext,
  compositeRelations,
  DEFAULT_LIMITS,
  dependencies,
  flatten,
  getBlock,
  groundParts,
  parseProject,
  selfChild,
  showTerm,
  type CheckReport,
  type Project,
} from '../src/index';
import { exampleText } from './helpers';

const engine = createNodeEngine();
afterAll(() => engine.dispose());

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}.gdg`, import.meta.url), 'utf8');

function project(text: string, name = 'test.gdg'): Project {
  const p = parseProject(text, name);
  expect(p.diagnostics).toEqual([]);
  return p;
}

const statuses = (r: CheckReport) => Object.fromEntries(r.objects.map((o) => [o.name, o.status]));
const object = (r: CheckReport, name: string) => r.objects.find((o) => o.name === name)!;
const gadget = (p: Project, name: string) => getBlock(p, name, 'gadget')!;
const ctxOf = (p: Project) => composeContext(p, engine);

const EXAMPLE = exampleText('sat3_to_col3');
const TRIANGLE = '    edge(t,f). edge(f,base). edge(t,base).\n    edge(at(o2,out), f)';

describe('parts', () => {
  it('reads placements, glue and exposures, with rules ground by clingo', async () => {
    const p = project(EXAMPLE);
    const parts = await groundParts(gadget(p, 'clause3'), {}, ctxOf(p));
    expect(parts.places.map((x) => `${x.gadget.name} ${x.key}`)).toEqual(['or2 o1', 'or2 o2']);
    expect(
      parts.glue.map(([a, b]) => [a, b].map((x) => `${showTerm(x.inst)}.${showTerm(x.port)}`)),
    ).toEqual([['o1.out', 'o2.a']]);
    expect(parts.expose).toHaveLength(9);
  });

  it('needs exactly one answer set (L06 at ground time)', async () => {
    const p = project(`${EXAMPLE}
gadget pick : col3 composite {
  ports { t. f. base. }
  parts { 1 { place(or2, o1); place(palette, o1) } 1. }
}`);
    await expect(groundParts(gadget(p, 'pick'), {}, ctxOf(p))).rejects.toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'L06' })],
    });
  });

  it('checks names that rules produce (L07 at ground time)', async () => {
    const p = project(`${EXAMPLE}
gadget bad : col3 composite {
  ports { t. }
  parts { place(or2, o1). glue((o1,K), (o1,nope)) :- K = t. }
}`);
    const e = await groundParts(gadget(p, 'bad'), {}, ctxOf(p)).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ComposeError);
    expect((e as ComposeError).diagnostics[0]).toMatchObject({ code: 'L07', block: 'bad' });
    expect((e as ComposeError).message).toMatch(/no port `nope`/);
  });
});

describe('flattening', () => {
  it('renames elements, glues ports to representatives, and keeps provenance', async () => {
    const p = project(EXAMPLE);
    const flat = await flatten(gadget(p, 'clause3'), {}, ctxOf(p));
    const facts = flat.facts.map(showTerm);
    // the glued element (o1,out) = (o2,a) is represented by the least member
    expect(facts).toContain('edge(at(o1,x),at(o1,out))');
    expect(facts).toContain('edge(at(o1,out),at(o2,x))');
    expect(facts.some((f) => f.includes('at(o2,a)'))).toBe(false);
    // composite ports name their classes
    expect(facts).toContain('edge(in(1),at(o1,x))');
    expect(facts).toContain('edge(in(3),at(o2,y))');
    // the palette triangle of three sources appears once
    expect(facts.filter((f) => f === 'edge(t,f)')).toHaveLength(1);
    expect(facts).toContain('edge(at(o2,out),f)');
    expect(flat.provenance.get('at(o1,x)')).toEqual({ path: ['o1'], local: 'x' });
    expect(flat.provenance.get('in(1)')).toEqual({ path: [], local: 'in(1)' });
    expect(new Set(facts).size).toBe(facts.length);
  });

  it('nests as at(I, at(J, e)) and passes parameters down with param/3', async () => {
    const p = project(fixture('nested'));
    const flat = await flatten(gadget(p, 'fourpaths'), {}, ctxOf(p));
    const facts = flat.facts.map(showTerm);
    // w1 has k = 2, so its p2 is a path of length 2; w2 has k = 3
    expect(facts).toContain('node(at(w1,at(p2,m(2))))');
    expect(facts).not.toContain('node(at(w1,at(p2,m(3))))');
    expect(facts).toContain('node(at(w2,at(p2,m(3))))');
    expect(flat.provenance.get('at(w2,at(p2,m(3)))')).toEqual({
      path: ['w2', 'p2'],
      local: 'm(3)',
    });
  });

  it('needs every stub implemented', async () => {
    const p = project(fixture('stub_workflow').replace(/^implement.*$/m, ''));
    await expect(flatten(gadget(p, 'clause3s'), {}, ctxOf(p))).rejects.toMatchObject({
      stubs: ['or2s'],
    });
  });

  it('flattens an implemented stub to its implementation, under the port renaming', async () => {
    const p = project(fixture('stub_workflow'));
    const flat = await flatten(gadget(p, 'clause3s'), {}, ctxOf(p));
    const facts = flat.facts.map(showTerm);
    expect(facts).toContain('edge(in(1),at(o1,u))'); // or2's x1 is the stub's a, exposed as in(1)
    expect(facts.some((f) => f.includes('x1'))).toBe(false);
  });
});

describe('abstract evaluation and refinement (milestone 5 acceptance)', () => {
  it('clause3 is Verified in both modes, with 25 rows on each side', async () => {
    const r = await checkProject(project(EXAMPLE), engine, { tests: false });
    const c = object(r, 'clause3');
    expect(c.status).toBe('verified');
    expect(c.sides!.abstract!.rows).toHaveLength(25);
    expect(c.sides!.concrete!.rows).toHaveLength(25);
    const iff = object(r, 'clause3_iff');
    expect(iff.status).toBe('verified');
    expect(iff.bindings!.map((b) => [b.side, b.status])).toEqual([
      ['abstract', 'verified'],
      ['concrete', 'verified'],
    ]);
  });

  it('gives self the kind facts of the elements it shares with the children', async () => {
    const p = project(EXAMPLE);
    const g = gadget(p, 'clause3');
    const ctx = ctxOf(p);
    const self = await selfChild(g, {}, await groundParts(g, {}, ctx), ctx);
    expect(self!.ports.map(showTerm).sort()).toEqual(['at(o2,out)', 'base', 'f', 't']);
    expect([...self!.kindFacts].sort()).toEqual([
      'node(at(o2,out))',
      'node(base)',
      'node(f)',
      'node(t)',
    ]);
  });

  it('removing the palette triangle from the composite gives a refinement failure', async () => {
    const p = project(EXAMPLE.replace(TRIANGLE, '    edge(at(o2,out), f)'));
    const r = await checkProject(p, engine, { only: 'clause3' });
    const c = object(r, 'clause3');
    expect(c.status).toBe('refuted');
    expect(c.sides!.abstract!.rows).toHaveLength(0);
    expect(c.refinement!.onlyAbstract).toHaveLength(0);
    expect(c.refinement!.onlyConcrete).toHaveLength(25);
    expect(r.ok).toBe(false);
  });

  it('composite ports inherit state; a composite without own facts has no self', async () => {
    const p = project(fixture('nested'));
    const g = gadget(p, 'twopaths');
    const ctx = ctxOf(p);
    expect(await selfChild(g, {}, await groundParts(g, {}, ctx), ctx)).toBeUndefined();
    const r = await compositeRelations(g, ctx);
    expect(r.status).toBe('verified');
    expect(r.relations.abstract!.rows).toEqual(r.relations.concrete!.rows);
  });

  it('combine rules must agree with observe rules on summaries', async () => {
    const r = await checkProject(project(fixture('summary')), engine);
    expect(statuses(r)).toEqual({
      seg: 'ok',
      two: 'verified',
      two_wrong: 'refuted',
      two_cost: 'verified',
    });
    const wrong = object(r, 'two_wrong');
    expect(wrong.refinement!.onlyAbstract.flat().some((a) => a.startsWith('summary(cost,'))).toBe(
      true,
    );
  });
});

describe('modes', () => {
  const withMode = (mode: string) =>
    project(
      EXAMPLE.replace(
        '    edge(at(o2,out), f). edge(at(o2,out), base).\n  }\n}',
        `    edge(at(o2,out), f). edge(at(o2,out), base).\n  }\n  mode ${mode}.\n}`,
      ),
    );

  it('mode abstract computes only the abstract side, unrefined', async () => {
    const r = await checkProject(withMode('abstract'), engine, { only: 'clause3' });
    const c = object(r, 'clause3');
    expect(c).toMatchObject({ status: 'ok', message: 'abstract, unrefined' });
    expect(Object.keys(c.sides!)).toEqual(['abstract']);
  });

  it('mode concrete computes only the flattened side, and allows witness queries', async () => {
    const p = withMode('concrete');
    const text = `${p.files[0]!.text}
property w on clause3 { exists C in color: sat(col(at(o1,x),C)). }`;
    const r = await checkProject(project(text), engine, { tests: false });
    expect(Object.keys(object(r, 'clause3').sides!)).toEqual(['concrete']);
    expect(object(r, 'clause3').relation!.rows).toHaveLength(25);
    expect(object(r, 'w').status).toBe('verified');
  });

  it('a witness query is an error on the abstract side, and left to the concrete side in mode both', async () => {
    const q = 'property w on clause3 { exists C in color: sat(col(at(o1,x),C)). }';
    const both = await checkProject(project(`${EXAMPLE}\n${q}`), engine, { only: 'w' });
    const w = object(both, 'w');
    expect(w.status).toBe('verified');
    expect(w.bindings!.map((b) => [b.side, b.status])).toEqual([
      ['abstract', 'not-checked'],
      ['concrete', 'verified'],
    ]);
    const abs = await checkProject(
      project(`${withMode('abstract').files[0]!.text}\n${q}`),
      engine,
      {
        only: 'w',
      },
    );
    expect(object(abs, 'w').status).toBe('error');
    expect(object(abs, 'w').message).toMatch(/only queries over interface atoms/);
  });
});

describe('stubs and implement (milestone 5 acceptance: the stub workflow)', () => {
  const STUBS = fixture('stub_workflow');
  const beforeImplement = STUBS.replace(/^implement.*$/m, '');

  it('1–2. composed stubs are checked abstractly: Verified, assuming stubs', async () => {
    const r = await checkProject(project(beforeImplement), engine);
    expect(statuses(r)).toMatchObject({
      or2s: 'ok',
      or2s_spec: 'ok',
      clause3s: 'ok',
      clause3s_iff: 'verified-assuming-stubs',
      or2: 'ok',
    });
    expect(object(r, 'clause3s').message).toMatch(/not refined: .*`or2s`/);
    expect(object(r, 'clause3s').sides!.abstract!.rows).toHaveLength(25);
    expect(object(r, 'clause3s_iff').message).toBe('assuming stubs: `or2s`');
    expect(object(r, 'or2s').relation!.rows).toHaveLength(21);
    expect(r.ok).toBe(true);
  });

  it('3–5. once implemented, the implement check and the refinement run, and stubs are no longer assumed', async () => {
    const r = await checkProject(project(STUBS), engine);
    expect(statuses(r)).toEqual({
      or2s: 'ok',
      or2s_spec: 'ok',
      clause3s: 'verified',
      clause3s_iff: 'verified',
      or2: 'ok',
      'or2s by or2': 'verified',
    });
    expect(object(r, 'clause3s').sides!.concrete!.rows).toHaveLength(25);
  });

  it('a wrong port renaming refutes the implement check; the concrete side shows the damage', async () => {
    const p = project(
      STUBS.replace('with a -> x1, b -> x2, out -> y', 'with a -> y, b -> x2, out -> x1'),
    );
    const r = await checkProject(p, engine);
    const i = object(r, 'or2s by or2');
    expect(i.status).toBe('refuted');
    expect(
      i.contract!.diff!.notAllowed.length + i.contract!.diff!.notRealisable.length,
    ).toBeGreaterThan(0);
    expect(object(r, 'clause3s').status).toBe('refuted');
    const iff = object(r, 'clause3s_iff');
    expect(iff.status).toBe('refuted');
    expect(iff.bindings!.map((b) => [b.side, b.status, b.message])).toEqual([
      [
        'abstract',
        'verified-assuming-stubs',
        'assuming stubs: `or2s` (its implementation is not verified)',
      ],
      ['concrete', 'refuted', undefined],
    ]);
  });

  it('ports that do not match are an error', async () => {
    const p = project(STUBS.replace('with a -> x1, b -> x2, out -> y', 'with a -> x1, b -> x2'));
    const r = await checkProject(p, engine, { only: 'or2s by or2' });
    expect(object(r, 'or2s by or2')).toMatchObject({ status: 'error' });
    expect(object(r, 'or2s by or2').message).toMatch(/no port `out`/);
  });

  it('a stub answers interface queries from its contract only', async () => {
    const p = project(`${STUBS}
property s1 on or2s { forall A in {tt,ff}: sat(state(a,A), state(b,A), state(out,A)). }
property s2 on or2s { sat(col(a,r)). }`);
    const r = await checkProject(p, engine);
    expect(object(r, 's1').status).toBe('verified');
    expect(object(r, 's2').status).toBe('error');
    expect(object(r, 's2').message).toMatch(/on a stub/);
  });
});

describe('fingerprints of composed checks', () => {
  const fp = (text: string, name: string) => {
    const p = project(text);
    return checkFingerprint(p, p.byName.get(name)!, 'v', DEFAULT_LIMITS);
  };

  it('cover the placed gadgets, and nothing else', async () => {
    const base = await fp(EXAMPLE, 'clause3_iff');
    expect(base).toBeDefined();
    expect(
      await fp(EXAMPLE.replace('edge(x,y). edge(x,out)', 'edge(x,out)'), 'clause3_iff'),
    ).not.toBe(base);
    expect(await fp(EXAMPLE.replace('edge(pos,neg). ', ''), 'clause3_iff')).toBe(base);
  });

  it('follow a stub to its contract and its implementation', () => {
    const p = project(fixture('stub_workflow'));
    expect([...dependencies(p, 'clause3s_iff')].sort()).toEqual([
      'clause3s',
      'clause3s_iff',
      'col3',
      'or2',
      'or2s',
      'or2s by or2',
      'or2s_spec',
    ]);
  });
});
