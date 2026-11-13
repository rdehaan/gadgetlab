import { createNodeEngine } from '@gadgetlab/engine/node';
import { describe, expect, it } from 'vitest';
import {
  applyChanges,
  diffText,
  editBlock,
  EditError,
  factsFromText,
  freshName,
  getBlock,
  groundFacts,
  layoutOf,
  lint,
  parseProject,
  type EditOp,
  type FactBlock,
} from '../src/index';
import { COL3 } from './helpers';

const engine = createNodeEngine();

/** Applies ops to block `g` of `COL3 + body` and returns the text after the header. */
function edit(body: string, ops: EditOp[], block = 'g'): string {
  const r = editBlock(COL3 + body, block, ops);
  // the reported change is exactly the difference
  expect(r.change ? applyChanges(COL3 + body, [r.change]) : COL3 + body).toBe(r.text);
  expect(r.text.startsWith(COL3)).toBe(true);
  return r.text.slice(COL3.length);
}

function factKeys(text: string, block = 'g'): string[] {
  const p = parseProject(text);
  const b = p.byName.get(block) as FactBlock;
  return factsFromText(getBlock(p, 'col3', 'problem')!, b)!.map((f) => f.key);
}

const OR2 = `gadget g : col3 {
  ports { a. b. out. }
  facts {
    % the vertices
    node(a;b;out;x;y).
    edge(a,x). edge(b,y).   % inputs
    edge(x,y).
    edge(x,out). edge(y,out).
  }
}
`;

describe('adding facts (rule 2)', () => {
  it('inserts one statement on a new line, keeping a trailing comment in place', () => {
    expect(edit(OR2, [{ op: 'add', facts: ['node(z)'] }])).toBe(
      OR2.replace('edge(x,out). edge(y,out).\n', 'edge(x,out). edge(y,out).\n    node(z).\n'),
    );
    const one = `gadget g : col3 {\n  ports { a. }\n  facts {\n    node(a). % last\n  }\n}\n`;
    expect(edit(one, [{ op: 'add', facts: ['edge(a, a)'] }])).toBe(
      one.replace('% last\n', '% last\n    edge(a,a).\n'),
    );
  });

  it('appends to an inline body, fills an empty one, and skips facts already there', () => {
    const inline = `gadget g : col3 { ports { a. } facts { node(a). } }\n`;
    expect(edit(inline, [{ op: 'add', facts: ['node(b)', 'node(a)'] }])).toBe(
      `gadget g : col3 { ports { a. } facts { node(a). node(b). } }\n`,
    );
    expect(
      edit(`gadget g : col3 { ports { } facts {} }\n`, [{ op: 'add', facts: ['node(a)'] }]),
    ).toBe(`gadget g : col3 { ports { } facts { node(a). } }\n`);
    expect(
      edit(`gadget g : col3 {\n  ports { }\n  facts {\n    % nothing yet\n  }\n}\n`, [
        { op: 'add', facts: ['node(a)', 'node(b)'] },
      ]),
    ).toBe(
      `gadget g : col3 {\n  ports { }\n  facts {\n    % nothing yet\n    node(a).\n    node(b).\n  }\n}\n`,
    );
    expect(edit(OR2, [{ op: 'add', facts: ['node(out)'] }])).toBe(OR2);
  });

  it('creates a missing sub-block', () => {
    expect(edit(`instance g : col3 {\n}\n`, [{ op: 'add', facts: ['node(a)'] }])).toBe(
      `instance g : col3 {\n  facts {\n    node(a).\n  }\n}\n`,
    );
  });
});

describe('removing facts (rules 2 and 3)', () => {
  it('removes one statement, and its line when it stood alone', () => {
    expect(edit(OR2, [{ op: 'remove', facts: ['edge(x,y)'] }])).toBe(
      OR2.replace('    edge(x,y).\n', ''),
    );
    expect(edit(OR2, [{ op: 'remove', facts: ['edge(a,x)'] }])).toBe(
      OR2.replace('edge(a,x). edge(b,y).', 'edge(b,y).'),
    );
    expect(edit(OR2, [{ op: 'remove', facts: ['edge(y,out)'] }])).toBe(
      OR2.replace('edge(x,out). edge(y,out).', 'edge(x,out).'),
    );
    // the comment after a removed statement stays
    expect(edit(OR2, [{ op: 'remove', facts: ['edge(a,x)', 'edge(b,y)'] }])).toBe(
      OR2.replace('edge(a,x). edge(b,y).   % inputs', '% inputs'),
    );
  });

  it('expands a pooled statement first', () => {
    expect(edit(OR2, [{ op: 'remove', facts: ['node(x)'] }])).toBe(
      OR2.replace('node(a;b;out;x;y).', 'node(a). node(b). node(out). node(y).'),
    );
    const interval = `instance g : col3 { facts { node(1..4). edge(1,2;3,4). } }\n`;
    expect(edit(interval, [{ op: 'remove', facts: ['node(2)', 'edge(3,4)'] }])).toBe(
      `instance g : col3 { facts { node(1). node(3). node(4). edge(1,2). } }\n`,
    );
  });

  it('keeps comments written inside an expanded statement', () => {
    const body = `instance g : col3 {\n  facts {\n    node(a; % first\n         b; %* second *% c).\n  }\n}\n`;
    expect(edit(body, [{ op: 'remove', facts: ['node(b)'] }])).toBe(
      `instance g : col3 {\n  facts {\n    node(a). node(c). %* second *% % first\n  }\n}\n`,
    );
  });

  it('empties an inline body cleanly', () => {
    expect(
      edit(`instance g : col3 { facts { node(a). } }\n`, [{ op: 'remove', facts: ['node(a)'] }]),
    ).toBe(`instance g : col3 { facts { } }\n`);
  });
});

describe('other operations', () => {
  it('replaces a fact in place', () => {
    expect(edit(OR2, [{ op: 'replace', fact: 'edge(x,y)', by: 'edge(y,x)' }])).toBe(
      OR2.replace('edge(x,y).', 'edge(y,x).'),
    );
    expect(edit(OR2, [{ op: 'replace', fact: 'edge(x,y)', by: 'edge(a,x)' }])).toBe(
      OR2.replace('    edge(x,y).\n', ''),
    );
  });

  it('renames an element in facts, ports and layout, keeping pools where it can (rule 6)', () => {
    const body = `gadget g : col3 {
  ports { a. out. }
  facts { node(a; out ;x). edge(a , x). edge(x,out). }
  layout { pos(a,1,2). pos(x,3,4). }
}
`;
    expect(edit(body, [{ op: 'rename', from: 'a', to: 'in(1)' }])).toBe(`gadget g : col3 {
  ports { in(1). out. }
  facts { node(in(1); out ;x). edge(in(1) , x). edge(x,out). }
  layout { pos(in(1),1,2). pos(x,3,4). }
}
`);
    // inside an interval the statement is expanded
    expect(
      edit(`instance g : col3 { facts { node(1..3). edge(1,2). } }\n`, [
        { op: 'rename', from: '2', to: 'two' },
      ]),
    ).toBe(`instance g : col3 { facts { node(1). node(two). node(3). edge(1,two). } }\n`);
    // only element positions are renamed: here `r` is also a colour and a predicate-free constant
    expect(() => edit(body, [{ op: 'rename', from: 'a', to: 'x' }])).toThrow(EditError);
  });

  it('toggles ports', () => {
    const body = `gadget g : col3 { ports { a. in(1;2). } facts { node(a;b;in(1);in(2)). } }\n`;
    expect(edit(body, [{ op: 'port', element: 'b', on: true }])).toBe(
      body.replace('in(1;2).', 'in(1;2). b.'),
    );
    expect(edit(body, [{ op: 'port', element: 'in(1)', on: false }])).toBe(
      body.replace('in(1;2).', 'in(2).'),
    );
    expect(edit(body, [{ op: 'port', element: 'a', on: true }])).toBe(body);
  });

  it('writes positions to layout, creating it when missing', () => {
    const moved = edit(OR2, [
      {
        op: 'move',
        positions: [
          { element: 'a', x: 10.4, y: -3 },
          { element: 'x', x: 0, y: 7 },
        ],
      },
    ]);
    expect(moved).toBe(
      OR2.replace(/\}\n$/, '  layout {\n    pos(a,10,-3).\n    pos(x,0,7).\n  }\n}\n'),
    );
    const again = edit(moved, [
      {
        op: 'move',
        positions: [
          { element: 'x', x: 5, y: 5 },
          { element: 'b', x: 1, y: 1 },
        ],
      },
    ]);
    expect(again).toBe(
      moved
        .replace('pos(x,0,7).', 'pos(x,5,5).')
        .replace('pos(x,5,5).\n', 'pos(x,5,5).\n    pos(b,1,1).\n'),
    );
    const p = parseProject(COL3 + again);
    expect(Object.fromEntries(layoutOf(p.byName.get('g') as FactBlock))).toEqual({
      a: { x: 10, y: -3 },
      x: { x: 5, y: 5 },
      b: { x: 1, y: 1 },
    });
    expect(lint(p).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('removes an element with its facts, port and position', () => {
    const body = `gadget g : col3 {
  ports { a. x. }
  facts {
    node(a;x;y).
    edge(a,x). edge(x,y).
    edge(a,y).
  }
  layout { pos(x,3,4). pos(a,0,0). }
}
`;
    expect(edit(body, [{ op: 'removeElements', elements: ['x'] }])).toBe(`gadget g : col3 {
  ports { a. }
  facts {
    node(a). node(y).
    edge(a,y).
  }
  layout { pos(a,0,0). }
}
`);
  });

  it('materialises rules into their ground facts (rule 4)', async () => {
    const body = `instance g : col3 {
  facts {
    node(x).
    #const n = 3.
    node(v(1..n)). % the chain
    edge(v(I),v(I+1)) :- I = 1..n-1.
  }
}
`;
    const before = parseProject(COL3 + body);
    const g = await groundFacts(before, before.byName.get('g') as FactBlock, engine);
    const out = edit(body, [
      { op: 'materialise', facts: g.facts.filter((f) => f.derived).map((f) => f.key) },
    ]);
    expect(out).toBe(`instance g : col3 {
  facts {
    node(x).
    node(v(1)).
    node(v(2)).
    node(v(3)).
    edge(v(1),v(2)).
    edge(v(2),v(3)).
    % the chain
  }
}
`);
    expect(new Set(factKeys(COL3 + out))).toEqual(new Set(g.facts.map((f) => f.key)));
  });

  it('refuses blocks it cannot edit, and facts that are not ground', () => {
    expect(() => editBlock(COL3 + OR2, 'col3', [{ op: 'add', facts: ['node(a)'] }])).toThrow(
      EditError,
    );
    expect(() => editBlock(COL3 + OR2, 'g', [{ op: 'add', facts: ['node(X)'] }])).toThrow(
      EditError,
    );
    expect(() => editBlock(COL3 + OR2, 'g', [{ op: 'add', facts: ['a. b'] }])).toThrow(EditError);
  });

  it('names new elements', () => {
    expect(freshName('n', new Set(['n1', 'n2', 'x']))).toBe('n3');
    expect(diffText('abcd', 'abXd')).toEqual({ from: 2, to: 3, insert: 'X' });
    expect(diffText('aa', 'aaa')).toEqual({ from: 2, to: 2, insert: 'a' });
    expect(diffText('same', 'same')).toBeUndefined();
  });
});

// ---------------------------------------------------------------- round trip

/** A small deterministic generator. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ['a', 'b', 'c', 'x', 'y', 'in(1)', 'in(2)', '1', '2', '3', 'v(a,1)'];

/** A random facts body with pools, intervals, comments and uneven layout. */
function randomBlock(rand: () => number): string {
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  const lines: string[] = [];
  const n = 1 + Math.floor(rand() * 6);
  for (let k = 0; k < n; k++) {
    const parts: string[] = [];
    const m = 1 + Math.floor(rand() * 3);
    for (let j = 0; j < m; j++) {
      const r = rand();
      if (r < 0.25) parts.push(`node(${pick(NAMES)};${pick(NAMES)}).`);
      else if (r < 0.35) parts.push('node(1..3).');
      else if (r < 0.5) parts.push(`node( ${pick(NAMES)} ).`);
      else if (r < 0.7) parts.push(`edge(${pick(NAMES)},${pick(NAMES)}).`);
      else if (r < 0.85)
        parts.push(`edge(${pick(NAMES)}, ${pick(NAMES)}; ${pick(NAMES)},${pick(NAMES)}).`);
      else parts.push(`node(${pick(NAMES)}). %* c${k}${j} *%`);
    }
    lines.push(
      `    ${parts.join(rand() < 0.5 ? ' ' : '  ')}${rand() < 0.4 ? `   % line ${k}` : ''}`,
    );
    if (rand() < 0.2) lines.push(`    % note ${k}`);
    if (rand() < 0.1) lines.push('');
  }
  const ports = rand() < 0.5 ? `a. ${pick(['in(1;2).', 'b.', 'x. y.'])}` : '';
  const layout = rand() < 0.5 ? `\n  layout { pos(a,1,2). pos(${pick(NAMES)},3,4). }` : '';
  return `gadget g : col3 {\n  ports { ${ports} }\n  facts {\n${lines.join('\n')}\n  }${layout}\n}\n`;
}

const comments = (text: string) =>
  [...text.matchAll(/%\*[\s\S]*?\*%|%[^\n]*/g)].map((m) =>
    m[0].replace(/^%\*?\s*|\s*\*%$/g, '').trim(),
  );

describe('round trip of random edits (spec §13)', () => {
  it('keeps the fact set right, the rest of the file untouched, and every comment', () => {
    const tail = `\n% after\ninstance other : col3 { facts { node(q). } }\n`;
    for (let seed = 1; seed <= 300; seed++) {
      const rand = rng(seed);
      const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
      let text = COL3 + randomBlock(rand) + tail;
      for (let step = 0; step < 6; step++) {
        const before = parseProject(text);
        const g = before.byName.get('g') as Extract<FactBlock, { kind: 'gadget' }>;
        const model = new Set(factKeys(text));
        const ports = new Set(g.ports.map((p) => p.key));
        const layout = new Map(layoutOf(g));
        const elems = new Set<string>(ports);
        for (const k of model) {
          const args = /^\w+\((.*)\)$/.exec(k)![1]!;
          for (const a of splitArgs(args)) elems.add(a);
        }
        let op: EditOp;
        const r = rand();
        const some = [...model];
        if (r < 0.2 || some.length === 0) {
          const f = rand() < 0.5 ? `node(${pick(NAMES)})` : `edge(${pick(NAMES)},${pick(NAMES)})`;
          op = { op: 'add', facts: [f] };
          model.add(f);
        } else if (r < 0.45) {
          const f = pick(some);
          op = { op: 'remove', facts: [f] };
          model.delete(f);
        } else if (r < 0.55) {
          const f = pick(some);
          const by = `edge(${pick(NAMES)},${pick(NAMES)})`;
          op = { op: 'replace', fact: f, by };
          model.delete(f);
          model.add(by);
        } else if (r < 0.7 && elems.size) {
          const from = pick([...elems]);
          const to = `z${step}`;
          op = { op: 'rename', from, to };
          for (const k of [...model]) {
            const m = /^(\w+)\((.*)\)$/.exec(k)!;
            const next = `${m[1]}(${splitArgs(m[2]!)
              .map((a) => (a === from ? to : a))
              .join(',')})`;
            model.delete(k);
            model.add(next);
          }
          if (ports.delete(from)) ports.add(to);
          if (layout.has(from)) {
            layout.set(to, layout.get(from)!);
            layout.delete(from);
          }
        } else if (r < 0.8 && elems.size) {
          const e = pick([...elems]);
          const on = !ports.has(e);
          op = { op: 'port', element: e, on };
          if (on) ports.add(e);
          else ports.delete(e);
        } else if (r < 0.9 && elems.size) {
          const e = pick([...elems]);
          op = { op: 'move', positions: [{ element: e, x: step, y: seed }] };
          layout.set(e, { x: step, y: seed });
        } else if (elems.size) {
          const e = pick([...elems]);
          op = { op: 'removeElements', elements: [e] };
          for (const k of [...model]) {
            const m = /^(\w+)\((.*)\)$/.exec(k)!;
            if (splitArgs(m[2]!).includes(e)) model.delete(k);
          }
          ports.delete(e);
          layout.delete(e);
        } else continue;

        const where = `seed ${seed}, step ${step}, ${JSON.stringify(op)}\n${text.slice(COL3.length)}`;
        const res = editBlock(text, 'g', [op]);
        const after = parseProject(res.text);
        const g2 = after.byName.get('g') as Extract<FactBlock, { kind: 'gadget' }>;
        // it still parses, and nothing new is wrong with it
        expect(after.diagnostics, where).toEqual(before.diagnostics);
        expect(new Set(factKeys(res.text)), where).toEqual(model);
        expect(new Set(g2.ports.map((p) => p.key)), where).toEqual(ports);
        expect(new Map(layoutOf(g2)), where).toEqual(layout);
        // nothing outside the block changes
        expect(res.text.startsWith(COL3), where).toBe(true);
        expect(res.text.endsWith(tail), where).toBe(true);
        expect(res.text.slice(COL3.length).startsWith('gadget g : col3 {\n  ports {'), where).toBe(
          true,
        );
        // every comment survives
        const kept = comments(res.text.slice(COL3.length));
        for (const c of comments(text.slice(COL3.length))) expect(kept, where).toContain(c);
        // statements the edit did not need to touch keep their text and order
        if (op.op === 'add' || op.op === 'move' || op.op === 'port') {
          const facts = (b: FactBlock) => b.subs.find((s) => s.name === 'facts')!.body;
          if (op.op !== 'add') expect(facts(g2), where).toBe(facts(g));
          else if (res.change) {
            // rule 2: an add is a pure insertion of one statement
            expect(res.change.from, where).toBe(res.change.to);
            expect(res.change.insert.trim(), where).toBe(`${op.facts[0]}.`);
          }
        }
        text = res.text;
      }
    }
  });

  it('agrees with clingo on the result', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rand = rng(1000 + seed);
      const text = COL3 + randomBlock(rand);
      const keys = factKeys(text);
      const res = editBlock(text, 'g', [
        { op: 'remove', facts: [keys[0]!] },
        { op: 'add', facts: ['edge(new,new)'] },
      ]);
      const p = parseProject(res.text.replace('facts {', 'facts {\n    #const gl_force = 1.'));
      const g = await groundFacts(p, p.byName.get('g') as FactBlock, engine);
      expect(g.viaSolver).toBe(true);
      expect(new Set(g.facts.map((f) => f.key))).toEqual(
        new Set([...keys.slice(1).filter((k) => k !== keys[0]), 'edge(new,new)']),
      );
    }
  });
});

/** Splits printed arguments at top-level commas. */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}
