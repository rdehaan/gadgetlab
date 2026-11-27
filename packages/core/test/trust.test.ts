// Encodings you can trust (milestone 14): known answers in instance blocks,
// a problem's `reference` decider, tests on a problem, and the sanity checks
// that run with them. The acceptance case: the worked example's sat3 and
// col3, given references and known answers, are Verified; a sign flipped in
// `ok/1` is caught by a known answer and by the reference test.
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  activeChecks,
  assembleReference,
  checkProject,
  getBlock,
  lint,
  luaInstance,
  parseProject,
  reportedBlocks,
  type CheckReport,
} from '../src/index';
import { exampleText } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

const SAT3_REFERENCE = `
  reference {                          % brute force over assignments, in Lua
    #script (lua)
    function satisfiable()
      local vars = {}
      for _, v in ipairs(instance.var) do vars[#vars + 1] = v[1] end
      for mask = 0, (1 << #vars) - 1 do
        local val, ok, all = {}, {}, true
        for i, x in ipairs(vars) do val[x] = (mask >> (i - 1)) & 1 == 1 end
        for _, l in ipairs(instance.lit) do
          if (l[4] == "pos") == val[l[3]] then ok[l[1]] = true end
        end
        for _, c in ipairs(instance.clause) do if not ok[c[1]] then all = false end end
        if all then return 1 end
      end
      return 0
    end
    #end.
    :- @satisfiable() = 0.
  }
`;

const COL3_REFERENCE = `
  reference {                          % guess a colour per node, without a choice rule
    col(N,C) :- node(N), color(C), not other(N,C).
    other(N,C) :- node(N), color(C), color(D), D != C, col(N,D).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
`;

const KNOWN = `
instance unsat_tiny : sat3 {
  facts { var(x). clause(c(1..2)). lit(c(1),1,x,pos). lit(c(2),1,x,neg). }
  expect no.
}
instance two_models : sat3 {
  facts { var(x;y). clause(c). lit(c,1,x,pos). lit(c,2,y,pos). }
  expect yes.
  expect count 3.
}
instance triangle : col3 {
  facts { node(a;b;c). edge(a,b). edge(b,c). edge(a,c). }
  expect count 6.
}
instance k4 : col3 {
  facts { node(a;b;c;d). edge(a,b). edge(b,c). edge(a,c). edge(a,d). edge(b,d). edge(c,d). }
  expect no.
}
test sat3_encoding on sat3 {
  instances {                          % two unit clauses over two variables: 16 instances
    var(x(1..2)). clause(c(1..2)).
    1 { lit(C,1,X,S) : var(X), sign(S) } 1 :- clause(C).
  }
  limit 0.
}
test col3_encoding on col3 {
  instances { node(n(1..4)). { edge(n(X),n(Y)) } :- X = 1..4, Y = 1..4, X < Y. }
  limit 0.
  expect parsimonious.
}
`;

/** The worked example with references, known answers and tests on both problems. */
function trusted(full = exampleText('sat3_to_col3')): string {
  // the example's own tests stand last; they are not about this milestone
  const text = full.slice(0, full.indexOf('\ntest small'));
  return (
    text
      .replace(
        '    :- clause(C), not ok(C).\n  }\n}',
        `    :- clause(C), not ok(C).\n  }\n${SAT3_REFERENCE}}`,
      )
      .replace(
        '    :- edge(X,Y), col(X,C), col(Y,C).\n  }\n  observe',
        `    :- edge(X,Y), col(X,C), col(Y,C).\n  }\n${COL3_REFERENCE}  observe`,
      ) + KNOWN
  );
}

const status = (r: CheckReport, name: string) => r.objects.find((o) => o.name === name);

async function check(text: string): Promise<CheckReport> {
  const p = parseProject(text, 'p.gdg');
  expect(p.diagnostics).toEqual([]);
  return checkProject(p, pool, { concurrency: pool.size, only: undefined, tests: true }).then(
    (r) => r,
  );
}

describe('known answers', () => {
  it('parses expect statements in instance blocks', () => {
    const p = parseProject(trusted(), 'p.gdg');
    expect(p.diagnostics).toEqual([]);
    expect(getBlock(p, 'two_models', 'instance')!.expect).toMatchObject({
      answer: 'yes',
      count: 3,
    });
    expect(getBlock(p, 'k4', 'instance')!.expect).toMatchObject({ answer: 'no' });
    // instances that state their answer get a report, others do not
    const names = reportedBlocks(p).map((b) => b.name);
    expect(names).toContain('k4');
    // a problem's tab checks the known answers of its instances on every edit
    expect(activeChecks(p, 'sat3')).toEqual(['unsat_tiny', 'two_models']);
    expect(activeChecks(p, 'k4')).toEqual(['k4']);
    const plain = parseProject(exampleText('sat3_to_col3'), 'p.gdg');
    expect(reportedBlocks(plain).some((b) => b.kind === 'instance')).toBe(false);
  });

  it('rejects malformed and contradictory expect statements', () => {
    const errs = (body: string) =>
      parseProject(
        `${trusted()}\ninstance bad : sat3 { facts { var(x). } ${body} }\n`,
        'p.gdg',
      ).diagnostics.map((d) => d.message);
    expect(errs('expect maybe.')[0]).toMatch(/expect yes/);
    expect(errs('expect yes. expect no.')[0]).toMatch(/given twice/);
    expect(errs('expect no. expect count 2.')[0]).toMatch(/contradicts/);
    expect(errs('expect count 0. expect yes.')[0]).toMatch(/contradicts/);
    expect(errs('expect count 1. expect count 2.')[0]).toMatch(/given twice/);
  });

  it('an expect count on a quantified problem is L17', () => {
    const text = `${exampleText('qcnf2_to_colext2')}\ninstance q : qcnf2 { facts { avar(x). } expect count 1. }\n`;
    const d = lint(parseProject(text, 'p.gdg'));
    expect(d.some((x) => x.code === 'L17' && /quantified/.test(x.message))).toBe(true);
  });
});

describe('the worked example with references and known answers', () => {
  it('is Verified and Tested', async () => {
    const r = await check(trusted());
    expect(r.diagnostics).toEqual([]);
    for (const n of ['unsat_tiny', 'two_models', 'triangle', 'k4'])
      expect(status(r, n)?.status, n).toBe('verified');
    expect(status(r, 'two_models')!.known).toMatchObject({ answer: 'yes', count: 3 });
    const sat = status(r, 'sat3_encoding')!;
    expect(sat.status).toBe('tested');
    expect(sat.test!.summary.subject).toBe('problem');
    expect(sat.test!.summary.source.no).toBeGreaterThan(0);
    expect(sat.test!.summary.warnings).toBeUndefined();
    const col = status(r, 'col3_encoding')!;
    expect(col.status).toBe('tested');
    expect(col.message).toMatch(/numbers of solutions agree on 63 yes-instances/);
    expect(col.test!.summary).toMatchObject({ instances: 64, complete: true });
  }, 120_000);

  it('a sign flipped in ok/1 is caught by a known answer and by the reference test', async () => {
    const broken = trusted().replace(
      'ok(C) :- lit(C,_,X,neg), not true(X).',
      'ok(C) :- lit(C,_,X,neg), true(X).',
    );
    const r = await check(broken);
    const known = status(r, 'unsat_tiny')!;
    expect(known.status).toBe('refuted');
    expect(known.message).toMatch(/expected a no-instance, but the encoding says yes/);
    expect(known.known!.witness).toEqual(['true(x)']);
    const t = status(r, 'sat3_encoding')!;
    expect(t.status).toBe('refuted');
    expect(t.test!.summary.kinds['reference-mismatch']).toBeGreaterThan(0);
    expect(t.message).toMatch(/encoding and reference disagree/);
    expect(r.ok).toBe(false);
  }, 120_000);

  it('a wrong count is refuted with the count found', async () => {
    const r = await check(trusted().replace('expect count 6.', 'expect count 5.'));
    expect(status(r, 'triangle')!.status).toBe('refuted');
    expect(status(r, 'triangle')!.message).toMatch(/expected 5 solutions, but the encoding has 6/);
  }, 60_000);

  it('a reference with a different number of solutions fails expect parsimonious', async () => {
    // a reference that may leave a node uncoloured has more solutions
    const loose = trusted().replace(
      '    col(N,C) :- node(N), color(C), not other(N,C).',
      '    { col(N,C) } :- node(N), color(C), not other(N,C).',
    );
    const r = await check(loose);
    const t = status(r, 'col3_encoding')!;
    expect(t.status).toBe('refuted');
    expect(t.test!.summary.kinds['count-mismatch']).toBeGreaterThan(0);
  }, 120_000);
});

describe('sanity checks', () => {
  it('warn when the encoding never says no, a witness predicate is never true, or the fragment adds a constraint', async () => {
    const text = `gadgetlab 1
problem col2 {
  sorts    { color = {r, g}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). mark(elem). }
  encoding { 1 { col(N,C) : color(C) } 1 :- node(N). }
  fragment {
    1 { col(N,C) : color(C) } 1 :- node(N).
    :- edge(X,Y).
  }
  reference { col(N,r) :- node(N). }
}
test always on col2 {
  instances { node(a;b). { edge(a,b) }. }
  limit 0.
}
`;
    const r = await check(text);
    const t = status(r, 'always')!;
    expect(t.status).toBe('tested');
    const w = t.test!.summary.warnings!;
    expect(w).toContain('the encoding never said no on this family');
    expect(w).toContain('witness predicate `mark/1` is never true in any solution');
    expect(w.some((x) => /fragment encoding has no solution on 1 yes-instance/.test(x))).toBe(true);
    expect(t.message).toMatch(/warning:/);
  }, 60_000);
});

describe('lint of tests on problems', () => {
  const base = trusted();
  const codes = (text: string) => lint(parseProject(text, 'p.gdg')).filter((d) => d.code === 'L17');
  it('a test on a problem needs a reference', () => {
    const text = base.replace(SAT3_REFERENCE, '\n');
    expect(codes(text)[0]!.message).toMatch(/has no `reference`/);
  });
  it('options for reductions only are L17', () => {
    const text = base.replace(
      '  limit 0.\n  expect parsimonious.',
      '  limit 0.\n  mode both.\n  expect levin.',
    );
    const msgs = codes(text).map((d) => d.message);
    expect(msgs.some((m) => /mode/.test(m))).toBe(true);
    expect(msgs.some((m) => /levin/.test(m))).toBe(true);
  });
  it('expect parsimonious needs a reference that derives witness predicates', () => {
    const text = base.replace(
      'test sat3_encoding on sat3 {',
      'test sat3_count on sat3 {\n  instances { var(x). }\n  expect parsimonious.\n}\ntest sat3_encoding on sat3 {',
    );
    expect(codes(text)[0]!.message).toMatch(/derives no witness predicate/);
  });
  it('a test on an unknown name still says what it expects', () => {
    const text = base.replace('test col3_encoding on col3', 'test col3_encoding on col4');
    const d = lint(parseProject(text, 'p.gdg'));
    expect(d.some((x) => /unknown reduction `col4`/.test(x.message))).toBe(true);
  });
});

describe('the reference program', () => {
  it('gives a Lua script the instance as a table', () => {
    const p = parseProject(trusted(), 'p.gdg');
    const sat3 = getBlock(p, 'sat3', 'problem')!;
    const lua = luaInstance(sat3, ['var(x)', 'clause(c(1))', 'lit(c(1),1,x,pos)']);
    expect(lua).toContain('["lit"] = {{"c(1)", 1, "x", "pos"}}');
    expect(lua).toContain('["var"] = {{"x"}}');
    const program = assembleReference(sat3, ['var(x)'], 'instance');
    expect(program.text).toContain('instance = {');
    // a reference without a script gets no prelude
    const col3 = getBlock(p, 'col3', 'problem')!;
    expect(assembleReference(col3, ['node(a)'], 'instance').text).not.toContain('#script');
  });
});
