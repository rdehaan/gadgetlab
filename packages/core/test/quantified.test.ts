// The quantified solver (spec §7), on the hand-checked instances of
// fixtures/qdnf2.gdg and on small problems that exercise each code path.
import { readFileSync } from 'node:fs';
import { createNodeEngine } from '@gadgetlab/engine/node';
import { describe, expect, it } from 'vitest';
import {
  decideInstance,
  decideQuantified,
  factsPart,
  getBlock,
  instanceWitnesses,
  parseProject,
  type Instance,
  type Project,
} from '../src/index';

const engine = createNodeEngine();
const qdnf2Text = readFileSync(new URL('./fixtures/qdnf2.gdg', import.meta.url), 'utf8');
const qdnf2 = parseProject(qdnf2Text, 'qdnf2.gdg');

/** The answers worked out by hand in the fixture's comments. */
const HAND_CHECKED: Record<string, 'yes' | 'no'> = {
  empty: 'no',
  empty_term: 'yes',
  one_e: 'yes',
  one_a: 'no',
  taut_a: 'yes',
  contradiction: 'no',
  order_matters: 'no',
  e_covers: 'yes',
  needs_x: 'yes',
  two_a: 'no',
  two_e: 'yes',
  a_blocks: 'no',
};

const instances = (p: Project) => p.blocks.filter((b): b is Instance => b.kind === 'instance');

describe('qdnf2 on hand-checked instances', () => {
  it('the fixture parses and names exactly the hand-checked instances', () => {
    expect(qdnf2.diagnostics).toEqual([]);
    expect(
      instances(qdnf2)
        .map((i) => i.name)
        .sort(),
    ).toEqual(Object.keys(HAND_CHECKED).sort());
  });

  for (const [name, answer] of Object.entries(HAND_CHECKED)) {
    it(`${name} is a ${answer}-instance, with and without the shortcut`, async () => {
      const inst = getBlock(qdnf2, name, 'instance')!;
      const fast = await decideInstance(qdnf2, inst, engine);
      expect(fast.answer).toBe(answer);
      expect(fast.stats!.shortcut).toBe(true);
      expect(fast.diagnostics).toEqual([]);
      const nested = await decideInstance(qdnf2, inst, engine, { shortcut: false });
      expect(nested.answer).toBe(answer);
      expect(nested.stats!.shortcut).toBe(false);
      expect(nested.move).toEqual(fast.move);
    });
  }

  it('reports the winning move of the exists block', async () => {
    const d = await decideInstance(qdnf2, getBlock(qdnf2, 'needs_x', 'instance')!, engine);
    expect(d.move).toEqual({ quantifier: 'exists', atoms: ['true(x)'] });
    const e = await decideInstance(qdnf2, getBlock(qdnf2, 'two_e', 'instance')!, engine);
    expect(e.move).toEqual({ quantifier: 'exists', atoms: ['true(x1)', 'true(x2)'] });
    // a no-instance with a leading exists block has no single move to show
    const n = await decideInstance(qdnf2, getBlock(qdnf2, 'a_blocks', 'instance')!, engine);
    expect(n.move).toBeUndefined();
  });

  it('the shortcut needs one call per existential answer set', async () => {
    const inst = getBlock(qdnf2, 'two_a', 'instance')!;
    const fast = await decideInstance(qdnf2, inst, engine);
    // one enumeration of the exists block (one answer set), one shortcut call
    expect(fast.stats!.calls).toBe(2);
    const nested = await decideInstance(qdnf2, inst, engine, { shortcut: false });
    expect(nested.stats!.calls).toBeGreaterThan(2);
  });

  it('the witness browser shows the answer and the move', async () => {
    const r = await instanceWitnesses(qdnf2, getBlock(qdnf2, 'needs_x', 'instance')!, engine);
    expect(r.status).toBe('ok');
    expect(r.decision!.answer).toBe('yes');
    expect(r.witnesses).toEqual([['true(x)']]);
    expect(r.message).toContain('yes-instance');
    const n = await instanceWitnesses(qdnf2, getBlock(qdnf2, 'one_a', 'instance')!, engine);
    expect(n.status).toBe('none');
    expect(n.decision!.answer).toBe('no');
  });
});

describe('budget and limits', () => {
  it('a budget overrun yields unknown, never an answer', async () => {
    const inst = getBlock(qdnf2, 'two_e', 'instance')!;
    const full = await decideInstance(qdnf2, inst, engine, { shortcut: false });
    expect(full.answer).toBe('yes');
    for (let budget = 0; budget < full.stats!.calls; budget++) {
      const d = await decideInstance(qdnf2, inst, engine, {
        shortcut: false,
        limits: { quantifiedCalls: budget },
      });
      expect(d.answer).toBe('unknown');
      expect(d.reason).toBe('budget');
      expect(d.message).toContain(`more than ${budget} solver calls`);
      expect(d.stats!.calls).toBe(budget);
    }
    const exact = await decideInstance(qdnf2, inst, engine, {
      shortcut: false,
      limits: { quantifiedCalls: full.stats!.calls },
    });
    expect(exact.answer).toBe('yes');
  });

  it('a cancelled decision is unknown', async () => {
    const c = new AbortController();
    c.abort();
    const d = await decideInstance(qdnf2, getBlock(qdnf2, 'two_e', 'instance')!, engine, {
      signal: c.signal,
    });
    expect(d.answer).toBe('unknown');
    expect(d.reason).toBe('cancelled');
  });
});

const header = `gadgetlab 1\n`;

describe('semantics of the levels', () => {
  // exists X forall Y exists Z: (X xor Y xor Z) for bits; and variants
  const three = (check: string) =>
    parseProject(
      `${header}problem p {
        instance { v(elem, int). }
        witness  { t(elem). }
        exists   { { t(X) } :- v(X,1). }
        forall   { { t(X) } :- v(X,2). }
        exists   { { t(X) } :- v(X,3). }
        check    { ${check} }
      }`,
      'three.gdg',
    );
  const decide = (p: Project, facts: string[], shortcut = true) =>
    decideQuantified(getBlock(p, 'p', 'problem')!, factsPart(facts, 'facts'), engine, { shortcut });

  it('three levels: the last exists can answer the forall', async () => {
    // z must equal y: possible, whatever x is
    const p = three(':- v(Z,3), v(Y,2), t(Z), not t(Y). :- v(Z,3), v(Y,2), not t(Z), t(Y).');
    const r = await decide(p, ['v(x,1)', 'v(y,2)', 'v(z,3)']);
    expect(r.answer).toBe('yes');
    expect(r.stats.shortcut).toBe(false);
  });

  it('three levels: the first exists cannot answer a later forall', async () => {
    // x must equal y, and x is chosen first
    const p = three(':- v(X,1), v(Y,2), t(X), not t(Y). :- v(X,1), v(Y,2), not t(X), t(Y).');
    expect((await decide(p, ['v(x,1)', 'v(y,2)', 'v(z,3)'])).answer).toBe('no');
    // without a universal variable the constraint is vacuous
    expect((await decide(p, ['v(x,1)', 'v(z,3)'])).answer).toBe('yes');
  });

  it('memoises on the projected context', async () => {
    // the check ignores the level-1 choice, so all its answer sets share one context below
    const p = parseProject(
      `${header}problem p {
        instance { v(elem, int). }
        witness  { t(elem). }
        exists   { { t(X) } :- v(X,1). aux(X) :- t(X). }
        forall   { { u(X) } :- v(X,2). }
        check    { :- u(X), not v(X,2). }
      }`,
      'memo.gdg',
    );
    const r = await decide(p, ['v(a,1)', 'v(b,1)', 'v(c,2)'], false);
    expect(r.answer).toBe('yes');
    // aux is not named later, so it is not passed on
    expect(r.move!.atoms.every((a) => a.startsWith('t('))).toBe(true);
  });

  it('an empty forall level is vacuously true, an empty exists level false', async () => {
    const make = (q: string) =>
      parseProject(
        `${header}problem p {
          instance { v(elem). }
          witness  { t(elem). }
          ${q} { { t(X) } :- v(X). :- not t(a). :- t(a). }
          check    { :- v(X). }
        }`,
        'empty.gdg',
      );
    for (const shortcut of [true, false]) {
      expect((await decide(make('forall'), ['v(a)'], shortcut)).answer).toBe('yes');
      expect((await decide(make('exists'), ['v(a)'], shortcut)).answer).toBe('no');
    }
  });

  it('falls back to nested enumeration when the check has a choice', async () => {
    const p = parseProject(
      `${header}problem p {
        instance { a(elem). e(elem). eq(elem, elem). }
        witness  { t(elem). }
        forall   { { t(X) } :- a(X). }
        check    { { t(X) } :- e(X). :- eq(X,Y), t(X), not t(Y). :- eq(X,Y), not t(X), t(Y). }
      }`,
      'choice.gdg',
    );
    const yes = await decide(p, ['a(x)', 'e(y)', 'eq(x,y)']);
    expect(yes.stats.shortcut).toBe(false);
    expect(yes.answer).toBe('yes');
    // two universal variables that must be equal: the universal player separates them
    const no = await decide(p, ['a(x)', 'a(z)', 'eq(x,z)']);
    expect(no.answer).toBe('no');
    expect(no.move!.quantifier).toBe('forall');
    expect(no.move!.atoms).toHaveLength(1);
  });

  it('enumerates past the first chunk of answer sets', async () => {
    // 2^7 = 128 existential answer sets; only the last kind (all true) wins
    const p = parseProject(
      `${header}problem p {
        instance { v(elem). }
        witness  { t(elem). }
        exists   { { t(X) } :- v(X). }
        check    { :- v(X), not t(X). }
      }`,
      'chunks.gdg',
    );
    const facts = [1, 2, 3, 4, 5, 6, 7].map((k) => `v(x${k})`);
    const r = await decide(p, facts);
    expect(r.answer).toBe('yes');
    expect(r.move!.atoms).toHaveLength(7);
  });

  it('shortcut and nested enumeration agree on a family of qdnf2 instances', async () => {
    const problem = getBlock(qdnf2, 'qdnf2', 'problem')!;
    const gen = await engine.solve({
      program: `sign(pos;neg). evar(x). avar(y1;y2). term(t1;t2;t3).
        var(V) :- evar(V). var(V) :- avar(V).
        1 { lit(T,I,V,S) : var(V), sign(S) } 1 :- term(T), I = 1..2.
        #show evar/1. #show avar/1. #show term/1. #show lit/4.`,
      models: 150,
      randomise: { seed: 7 },
    });
    expect(gen.models.length).toBe(150);
    const count = { yes: 0, no: 0 };
    for (const facts of gen.models) {
      const part = factsPart(facts, 'facts');
      const a = await decideQuantified(problem, part, engine);
      const b = await decideQuantified(problem, part, engine, { shortcut: false });
      expect(a.answer).toBe(b.answer);
      count[a.answer as 'yes' | 'no']++;
    }
    expect(count.yes).toBeGreaterThan(0);
    expect(count.no).toBeGreaterThan(0);
  }, 120_000);

  it('agrees with a saturation encoding on instances without existential variables', async () => {
    // forall Y phi as a disjunctive program: guess Y, derive w if some term is
    // true, and saturate. It has an answer set iff every Y makes a term true.
    const saturation = `
      yt(Y) | yf(Y) :- avar(Y).
      ltrue(T,I) :- lit(T,I,Y,pos), yt(Y).
      ltrue(T,I) :- lit(T,I,Y,neg), yf(Y).
      w :- term(T), ltrue(T,I) : lit(T,I,_,_).
      yt(Y) :- w, avar(Y).  yf(Y) :- w, avar(Y).
      :- not w.
    `;
    const problem = getBlock(qdnf2, 'qdnf2', 'problem')!;
    const gen = await engine.solve({
      program: `sign(pos;neg). avar(y1;y2;y3). term(t1;t2;t3;t4).
        1 { lit(T,I,V,S) : avar(V), sign(S) } 1 :- term(T), I = 1..2.
        #show avar/1. #show term/1. #show lit/4.`,
      models: 100,
      randomise: { seed: 3 },
    });
    let yes = 0;
    for (const facts of gen.models) {
      const native = await engine.solve({
        program: `${facts.map((f) => `${f}.`).join(' ')} ${saturation}`,
        models: 1,
      });
      const ours = await decideQuantified(problem, factsPart(facts, 'facts'), engine);
      expect(ours.answer).toBe(native.status === 'sat' ? 'yes' : 'no');
      if (ours.answer === 'yes') yes++;
    }
    expect(yes).toBeGreaterThan(0);
    expect(yes).toBeLessThan(100);
  }, 120_000);
});

describe('errors', () => {
  it('maps a clingo error in a block to its line', async () => {
    const text = `${header}problem p {
  instance { v(elem). }
  witness  { t(elem). }
  forall   { { t(X) } :- v(X). }
  check    {
    ok :- t(X), .
  }
}
instance i : p { facts { v(a). } }
`;
    const p = parseProject(text, 'err.gdg');
    const d = await decideInstance(p, getBlock(p, 'i', 'instance')!, engine);
    expect(d.answer).toBe('error');
    const e = d.diagnostics.find((x) => x.severity === 'error')!;
    expect(e.line).toBe(7);
    expect(e.file).toBe('err.gdg');
  });
});
