// Generator families (M21): generator blocks, `instances from <generator> with …`,
// the library generators `std:gen_*`, `up to renaming.` and `balance.`.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  canonicalForm,
  checkProject,
  lint,
  loadProject,
  parseProject,
  type Problem,
  type Test,
} from '../src/index';
import { diskLoader, libraryDir } from './helpers';

const engine = createNodePool();
afterAll(() => engine.dispose());

/** A project from a root text that includes library files. */
const project = (text: string) =>
  loadProject('root.gdg', (p) => (p === 'root.gdg' ? Promise.resolve(text) : diskLoader(p)));

async function runOne(text: string, name: string) {
  const p = await project(text);
  expect([...p.diagnostics, ...lint(p)].filter((d) => d.severity === 'error')).toEqual([]);
  const report = await checkProject(p, engine, { only: name, concurrency: engine.size });
  return report.objects.find((o) => o.name === name)!;
}

describe('generator blocks', () => {
  it('parse, and a test passes them constants', () => {
    const p = parseProject(
      `gadgetlab 1
generator g { instances { #const n = 2. node(v(1..n)). } }
test t on col3 { instances from g with n = 3, m = -1. up to renaming. balance. }
`,
    );
    const g = p.byName.get('g')!;
    expect(g.kind).toBe('generator');
    const t = p.byName.get('t') as Test;
    expect(t.instancesFrom?.map((r) => r.name)).toEqual(['g']);
    expect(t.generatorConsts).toEqual([
      { name: 'n', value: 3 },
      { name: 'm', value: -1 },
    ]);
    expect(t.options.map((o) => o.name)).toEqual(['renaming', 'balance']);
    // L21: m is not a constant of g
    expect(lint(p).find((d) => d.code === 'L21')?.message).toBe(
      'generator `g` declares no constant `m` (it has n)',
    );
  });

  it('reports a wrong use of a generator (L21)', () => {
    const p = parseProject(
      `gadgetlab 1
problem q { instance { node(elem). } witness { in(elem). } encoding { { in(X) } :- node(X). } }
instance a : q { facts { node(x). } }
test t1 on q { instances from a with n = 2. }
test t2 on q { instances from a. balance. }
`,
    );
    expect(
      lint(p)
        .filter((d) => d.code === 'L21')
        .map((d) => d.message),
    ).toEqual([
      '`a` is a instance, not a generator',
      '`balance` needs a generated family; this test lists instance blocks',
    ]);
  });

  it('a library generator loads without an include line', async () => {
    const p = await project(`gadgetlab 1
include "std:col3".
test t on col3 { instances from std:gen_graph with n = 3. }
`);
    expect(p.byName.get('gen_graph')?.kind).toBe('generator');
    expect(p.diagnostics).toEqual([]);
  });
});

describe('canonicalForm', () => {
  const p = parseProject(
    `gadgetlab 1\nproblem g { instance { node(elem). edge(elem, elem). k(int). } witness { in(elem). } encoding { } }\n`,
  );
  const g = p.byName.get('g') as Problem;
  it('gives renamed instances the same key and different ones different keys', () => {
    const a = canonicalForm(g, ['node(a)', 'node(b)', 'node(c)', 'edge(a,b)', 'k(1)']);
    const b = canonicalForm(g, ['node(x)', 'node(y)', 'node(z)', 'edge(z,y)', 'k(1)']);
    const c = canonicalForm(g, ['node(x)', 'node(y)', 'node(z)', 'edge(z,y)', 'k(2)']);
    expect(a.exact).toBe(true);
    expect(a.key).toBe(b.key);
    expect(a.key).not.toBe(c.key);
  });
});

describe('library generators', () => {
  const dir = fileURLToPath(new URL('std/', libraryDir));
  const gens = readdirSync(dir).filter((f) => f.startsWith('gen_') && f.endsWith('.gdg'));

  it('each file holds one generator named after it, and parses without problems', async () => {
    expect(gens.length).toBeGreaterThanOrEqual(8);
    for (const f of gens) {
      const name = f.slice(0, -4);
      const p = await loadProject(`std:${name}`, diskLoader);
      expect(p.blocks.map((b) => [b.name, b.kind])).toEqual([[name, 'generator']]);
      expect([...p.diagnostics, ...lint(p)]).toEqual([]);
    }
  });

  it('graphs up to isomorphism: 11 on four nodes, 34 on five', async () => {
    for (const [n, count] of [
      [4, 11],
      [5, 34],
    ] as const) {
      const o = await runOne(
        `gadgetlab 1
include "std:col3".
test t on col3 { instances from std:gen_graph with n = ${n}. up to renaming. limit 0. }
`,
        't',
      );
      expect(o.test!.summary.instances, `n = ${n}`).toBe(count);
      expect(o.test!.summary.renamed?.exact).toBe(true);
      expect(o.status).toBe('tested');
    }
  }, 300_000);

  it('directed graphs on three nodes up to isomorphism: 16', async () => {
    const o = await runOne(
      `gadgetlab 1
include "std:hamcycle".
test t on hamcycle { instances from std:gen_digraph with n = 3. up to renaming. limit 0. }
`,
      't',
    );
    expect(o.test!.summary.instances).toBe(16);
  }, 120_000);

  it('planted formulas are all satisfiable', async () => {
    const o = await runOne(
      `gadgetlab 1
include "std:sat3".
test t on sat3 { instances from std:gen_3cnf_planted with n = 4, m = 12. sample 30 seed 3. }
`,
      't',
    );
    expect(o.test!.summary.source).toEqual({ yes: o.test!.summary.instances, no: 0 });
    expect(o.test!.summary.instances).toBeGreaterThan(20);
  }, 120_000);

  it('balance keeps as many yes- as no-instances', async () => {
    const o = await runOne(
      `gadgetlab 1
include "std:indset".
test t on indset { instances from std:gen_graph_k with n = 3, kmax = 3. balance. limit 0. }
`,
      't',
    );
    const s = o.test!.summary;
    expect(s.source.yes).toBe(s.source.no);
    expect(s.balance).toEqual({
      yes: s.source.yes,
      no: s.source.no,
      dropped: 24 - 2 * s.source.yes,
    });
    expect(o.message).toContain('balanced');
  }, 120_000);
});
