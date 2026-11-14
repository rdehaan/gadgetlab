import { describe, expect, it } from 'vitest';
import { getBlock, parseProject, showTerm, subBlock, type Block } from '../src/index';
import { example } from './helpers';

const parse = (body: string) => parseProject(`gadgetlab 1\n${body}`);
const errors = (body: string) => parse(body).diagnostics.filter((d) => d.severity === 'error');

describe('block parser', () => {
  it('parses the worked example without diagnostics', () => {
    const p = example('sat3_to_col3');
    expect(p.diagnostics).toEqual([]);
    expect(p.blocks.map((b) => `${b.kind} ${b.name}`)).toEqual([
      'problem sat3',
      'problem col3',
      'gadget palette',
      'gadget varg',
      'property varg_bool',
      'gadget or2',
      'property or2_iff',
      'contract or2_spec',
      'gadget clause3',
      'property clause3_iff',
      'reduction sat3_to_col3',
      'test small',
      'test tiny',
    ]);
  });

  it('reads problem declarations', () => {
    const p = example('sat3_to_col3');
    const sat3 = getBlock(p, 'sat3', 'problem')!;
    expect([...sat3.sorts].map(([k, v]) => [k, v.map(showTerm)])).toEqual([
      ['sign', ['pos', 'neg']],
    ]);
    expect(sat3.instanceSig.map((d) => `${d.name}(${d.args.join(',')})`)).toEqual([
      'var(elem)',
      'clause(elem)',
      'lit(elem,int,elem,sign)',
    ]);
    expect(sat3.witnessSig.map((d) => d.name)).toEqual(['true']);
    const col3 = getBlock(p, 'col3', 'problem')!;
    expect(col3.subs.map((s) => s.name)).toEqual([
      'sorts',
      'instance',
      'witness',
      'encoding',
      'observe',
      'view',
    ]);
  });

  it('reads gadget headers, ports and sub-block bodies verbatim', () => {
    const p = example('sat3_to_col3');
    const or2 = getBlock(p, 'or2', 'gadget')!;
    expect(or2.variant).toBe('concrete');
    expect(or2.ports.map((x) => x.key)).toEqual(['a', 'b', 'out', 't', 'f', 'base']);
    const facts = subBlock(or2, 'facts')!;
    expect(facts.body).toContain('edge(x,out). edge(y,out).');
    // the body starts right after `{`, and the offset points there in the file
    expect(facts.file.text.slice(facts.bodyStart - 1, facts.bodyStart)).toBe('{');
    const clause3 = getBlock(p, 'clause3', 'gadget')!;
    expect(clause3.variant).toBe('composite');
    expect(clause3.mode).toBe('both');
    expect(clause3.ports.map((x) => x.key)).toEqual(['in(1)', 'in(2)', 'in(3)', 't', 'f', 'base']);
  });

  it('reads properties, reductions and tests', () => {
    const p = example('sat3_to_col3');
    const prop = getBlock(p, 'or2_iff', 'property')!;
    expect(prop.gadget.name).toBe('or2');
    expect(prop.formula!.text).toMatch(
      /^forall A, B in \{tt, ff\}:\s+sat\(.*\(A = tt \| B = tt\)$/s,
    );
    const red = getBlock(p, 'sat3_to_col3', 'reduction')!;
    expect([red.source.name, red.target.name]).toEqual(['sat3', 'col3']);
    expect(red.subs.map((s) => s.name)).toEqual([
      'rules',
      'forward abstract',
      'backward abstract',
      'forward concrete',
      'backward concrete',
    ]);
    const test = getBlock(p, 'small', 'test')!;
    expect(test.options.map((o) => [o.name, ...o.args])).toEqual([
      ['sample', '2000', '1'],
      ['expect', 'equivalent'],
      ['mode', 'both'],
    ]);
  });

  it('reads every header form', () => {
    const p = parse(`
      gadget s : col3 stub { ports { a. } }
      gadget c : col3 composite { ports { a. } parts { } mode concrete. }
      contract k on s exact { table { state(a,tt). empty. } }
      property q on g for w in 1..4, c in {r, g}, s in sign { assuming { :- state(a,bb). } forall K in 0..8: sat(summary(cost,K)) -> K >= w. }
      implement s by g with a -> in(1), b -> b.
      instance i : col3 { facts { node(n). } }
      test t on r { instances from i, j. limit 5. timeout 3. witnesses 4. expect no_to_no. }
      gadget g : col3 { params { w = 3. k = -2. } ports { a. } facts { node(a). } }
    `);
    expect(p.diagnostics).toEqual([]);
    const get = <K extends Block['kind']>(n: string, k: K) => getBlock(p, n, k)!;
    expect(get('s', 'gadget').variant).toBe('stub');
    expect(get('c', 'gadget').mode).toBe('concrete');
    expect(get('k', 'contract').mode).toBe('exact');
    const q = get('q', 'property');
    expect(q.sweeps.map((s) => [s.param, s.domain])).toEqual([
      ['w', '1..4'],
      ['c', '{r, g}'],
      ['s', 'sign'],
    ]);
    expect(q.formula!.text).toBe('forall K in 0..8: sat(summary(cost,K)) -> K >= w');
    expect(subBlock(q, 'assuming')!.body.trim()).toBe(':- state(a,bb).');
    const impl = get('s', 'gadget') && p.blocks.find((b) => b.kind === 'implement')!;
    expect(impl.kind === 'implement' && impl.renaming.map((r) => `${r.from}->${r.to}`)).toEqual([
      'a->in(1)',
      'b->b',
    ]);
    const t = get('t', 'test');
    expect(t.instancesFrom!.map((r) => r.name)).toEqual(['i', 'j']);
    expect(t.options.map((o) => o.name)).toEqual(['limit', 'timeout', 'witnesses', 'expect']);
    expect(get('g', 'gadget').params.map((x) => [x.name, x.value])).toEqual([
      ['w', 3],
      ['k', -2],
    ]);
  });

  it('matches braces across comments, strings and Lua scripts', () => {
    const p = parse(`
      problem p {
        instance { v(elem). }   % } a stray brace in a comment
        witness { w(elem). }
        encoding {
          s("}"). %* { *%
          #script (lua)
            function f(x) return "}" end
          #end.
          { w(X) } :- v(X).
        }
      }`);
    expect(p.diagnostics).toEqual([]);
    expect(subBlock(p.blocks[0]!, 'encoding')!.body).toContain('{ w(X) } :- v(X).');
  });

  it('requires the version line and names supported versions', () => {
    expect(parseProject('problem p { }').diagnostics[0]!.message).toMatch(/gadgetlab 1/);
    const d = parseProject('gadgetlab 7\n').diagnostics[0]!;
    expect(d.message).toBe('unknown format version 7; this build reads version 1');
    expect([d.line, d.col]).toEqual([1, 11]);
  });

  it('reports syntax errors at their position and recovers at the next block', () => {
    const p = parse(`gadget g col3 { ports { a. } }
problem p { instance { v(elem). } witness { } encoding { } }`);
    expect(p.diagnostics).toMatchObject([
      { severity: 'error', line: 2, col: 10, message: expect.stringMatching(/`:`/) },
    ]);
    expect(p.blocks.map((b) => b.name)).toEqual(['p']);
  });

  it('reports bad statements, options and declarations', () => {
    expect(errors('problem p { foo. instance { } witness { } }')[0]!.message).toMatch(
      /unexpected statement/,
    );
    expect(errors('test t on r { instances from a. limit x. }')[0]!.message).toMatch(
      /malformed option/,
    );
    expect(errors('test t on r { instances from a. frobnicate 3. }')[0]!.message).toMatch(
      /unknown test option/,
    );
    expect(errors('gadget g : p { mode both. ports { } facts { } }')[0]!.message).toMatch(
      /only allowed in a composite/,
    );
    expect(
      errors('problem p { sorts { elem = {a}. } instance { } witness { } }')[0]!.message,
    ).toMatch(/built-in/);
    expect(errors('problem p { instance { e(elem, colour). } witness { } }')[0]!.message).toMatch(
      /unknown sort `colour`/,
    );
    expect(errors('gadget g : p { ports { "a". } facts { } }')[0]!.message).toMatch(/strings/);
    expect(errors('gadget g : p { ports { a. a. } facts { } }')[0]!.message).toMatch(/twice/);
    expect(errors('gadget g : p { params { w = x. } ports { } facts { } }')[0]!.message).toMatch(
      /integer default/,
    );
    expect(errors('property q on g { forall A in {a}: sat(state(a,A)) }')[0]!.message).toMatch(
      /full stop/,
    );
    expect(errors('gadget g : p { ports { a. } facts { node(a).')[0]!.message).toMatch(
      /never closed/,
    );
    expect(errors('problem p { } include "x.gdg".')[0]!.message).toMatch(
      /directly after the version line/,
    );
    expect(errors('gadget Bad : p { }')[0]!.message).toMatch(/invalid name/);
  });
});
