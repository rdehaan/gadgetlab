import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  checkFingerprint,
  checkProject,
  DEFAULT_LIMITS,
  fingerprint,
  isStale,
  MemoryCache,
  parseProject,
  type ObjectReport,
  type Project,
} from '../src/index';
import { COL3, exampleText, fakeEngine } from './helpers';

const fp = (p: Project, name: string, engine = 'clingo-wasm 0.6.0 / clingo 5.8.1') =>
  checkFingerprint(p, p.byName.get(name)!, engine, DEFAULT_LIMITS);

describe('fingerprints', () => {
  it('hash canonical JSON with SHA-256', async () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(await fingerprint({ b: 1, a: 2 })).toBe(await fingerprint({ a: 2, b: 1 }));
    expect(await fingerprint('')).toBe(
      'sha256:12ae32cb1ec02d01eda3581b127c1fee3b0dc53572ed6baf239721a03d82e126',
    );
  });

  it('are stable, and change with the check inputs only', async () => {
    const text = exampleText('sat3_to_col3');
    const base = parseProject(text);
    const names = ['or2', 'or2_iff', 'or2_spec', 'varg_bool'];
    const before = await Promise.all(names.map((n) => fp(base, n)));
    expect(before.every((x) => /^sha256:[0-9a-f]{64}$/.test(x!))).toBe(true);
    expect(await Promise.all(names.map((n) => fp(parseProject(text), n)))).toEqual(before);

    // a different formula changes the property only
    const f = parseProject(text.replace('(A = tt | B = tt)', '(B = tt | A = tt)'));
    expect(await fp(f, 'or2_iff')).not.toBe(before[1]);
    expect(await fp(f, 'or2')).toBe(before[0]);
    // comments and layout of the formula do not matter
    const c = parseProject(text.replace('(A = tt | B = tt).', '(A = tt   |  B = tt). % note'));
    expect(await fp(c, 'or2_iff')).toBe(before[1]);
    // an edge of or2 changes everything about or2, nothing about varg
    const e = parseProject(text.replace('edge(x,y). edge(x,out)', 'edge(x,out)'));
    expect(await fp(e, 'or2')).not.toBe(before[0]);
    expect(await fp(e, 'or2_iff')).not.toBe(before[1]);
    expect(await fp(e, 'or2_spec')).not.toBe(before[2]);
    expect(await fp(e, 'varg_bool')).toBe(before[3]);
    // so does the engine version
    expect(await fp(base, 'or2', 'clingo 9')).not.toBe(before[0]);
    expect(isStale({ fingerprint: before[0] }, (await fp(e, 'or2'))!)).toBe(true);
  });
});

describe('the result cache', () => {
  it('never re-runs an unchanged check', async () => {
    const p = parseProject(
      COL3 +
        'gadget g : col3 { ports { t. } facts { node(t). } }\nproperty q on g { sat(state(t,tt)). }',
    );
    const cache = new MemoryCache<ObjectReport>();
    const engine = fakeEngine({ models: [['state(t,tt)']] });
    const first = await checkProject(p, engine, { cache });
    expect(first.objects.map((o) => o.status)).toEqual(['ok', 'verified']);
    expect(engine.seen).toHaveLength(1); // one relation shared by the gadget and its property
    expect(cache.size).toBe(2);
    const again = await checkProject(p, engine, { cache });
    expect(engine.seen).toHaveLength(1);
    expect(again.objects.map((o) => [o.status, o.cached])).toEqual([
      ['ok', true],
      ['verified', true],
    ]);
  });
});
