// Review notes (M19): `%@` comments that carry the review loop between the
// author and an AI. They are parsed by core, edited as text, and ignored by
// every check.
import { describe, expect, it } from 'vitest';
import {
  addNoteEdit,
  applyChanges,
  blockHash,
  checkFingerprint,
  DEFAULT_LIMITS,
  handoffPrompt,
  lint,
  noteMarkers,
  parseNotes,
  parseProject,
  replyEdit,
  reviewOverview,
  roundEdit,
  stampEdit,
  statusEdit,
} from '../src/index';
import { COL3 } from './helpers';

const TEXT = `gadgetlab 1

%@ round 1 (ai): First version from the sketch.
%@ sketch S1: Every variable becomes a gadget with
%@   two literal ports.
%@ sketch S2: Each clause is an OR of its literals.

%@ question #q1 (ai, open) [S2]: Is the palette shared by every gadget?

${COL3.replace('gadgetlab 1\n', '')}
%@ implements S1
%@ highlight #h1 (ai) [S1]: The two ports are complementary.
gadget varg : col3 {
  ports { pos. neg. t. f. base. }
  facts {
    node(pos; neg; t; f; base).
    edge(t,f). edge(f,base). edge(t,base).
    %@ change #c1 (human): Draw this edge as a triangle.
    %@
    %@   With base in the middle.
    edge(pos,neg).
    edge(pos,base). edge(neg,base).
  }
}
%@ reply #q1 (human): Yes, one palette.
`;

const project = () => parseProject(TEXT, 'review.gdg');

describe('parseNotes', () => {
  it('reads rounds, the sketch, implements and threads', () => {
    const doc = parseNotes(project());
    expect(doc.problems).toEqual([]);
    expect(doc.revision).toBe(1);
    expect(doc.rounds[0]).toMatchObject({
      n: 1,
      author: 'ai',
      text: 'First version from the sketch.',
    });
    expect(doc.sketch.map((s) => [s.step, s.text])).toEqual([
      ['S1', 'Every variable becomes a gadget with two literal ports.'],
      ['S2', 'Each clause is an OR of its literals.'],
    ]);
    expect([...doc.implements]).toEqual([['varg', ['S1']]]);
    expect(doc.threads.map((t) => [t.id, t.kind, t.author, t.status, t.block])).toEqual([
      ['q1', 'question', 'ai', 'open', undefined],
      ['h1', 'highlight', 'ai', undefined, 'varg'],
      ['c1', 'change', 'human', 'open', 'varg'],
    ]);
  });

  it('attaches replies, keeps paragraphs, and points notes inside a block at the next line', () => {
    const doc = parseNotes(project());
    const q1 = doc.threads.find((t) => t.id === 'q1')!;
    expect(q1.replies).toMatchObject([{ author: 'human', text: 'Yes, one palette.' }]);
    expect(q1.steps).toEqual(['S2']);
    const c1 = doc.threads.find((t) => t.id === 'c1')!;
    expect(c1.text).toBe('Draw this edge as a triangle.\n\nWith base in the middle.');
    const lines = TEXT.split('\n');
    expect(lines[c1.anchorLine! - 1]).toContain('edge(pos,neg).');
  });

  it('reports malformed note lines as L20 warnings', () => {
    const p = parseProject(
      `gadgetlab 1\n%@  stray continuation\n\n%@ question (ai): no id\n%@ frobnicate #x (ai): what\n%@ reply #zz (human): to nothing\n%@ note #n1 (robot): who\n%@ question #q1 (ai) [S9]: unknown step\n%@ sketch S1: a step\n`,
      'bad.gdg',
    );
    const d = lint(p).filter((x) => x.code === 'L20');
    expect(d.map((x) => x.message)).toEqual([
      'a continuation line must follow a note header',
      'a question needs an id: `%@ question #<id> (ai|human): …`',
      expect.stringContaining('unknown note keyword `frobnicate`'),
      'a note names its author first: `(ai)` or `(human)`',
      'a reply to #zz, but no note has that id',
      '#q1 refers to S9, which the sketch does not define',
    ]);
    expect(d.every((x) => x.severity === 'warning')).toBe(true);
  });
});

describe('note edits', () => {
  it('adds notes before a block, inside it, and at project level', () => {
    const p = project();
    const doc = parseNotes(p);
    const before = addNoteEdit(p, doc, {
      kind: 'question',
      author: 'human',
      text: 'Why five ports?',
      block: 'varg',
    });
    expect(before.id).toBe('q2');
    const lines = TEXT.split('\n');
    const line = lines.findIndex((l) => l.includes('edge(pos,base).')) + 1;
    const inside = addNoteEdit(p, doc, {
      kind: 'todo',
      author: 'human',
      text: 'Check this.',
      block: 'varg',
      line,
    });
    const top = addNoteEdit(p, doc, { kind: 'note', author: 'human', text: 'Looks good overall.' });
    const after = parseProject(applyChanges(TEXT, [before, inside, top]), 'review.gdg');
    const d2 = parseNotes(after);
    expect(d2.problems).toEqual([]);
    const byId = new Map(d2.threads.map((t) => [t.id, t]));
    expect(byId.get('q2')).toMatchObject({ block: 'varg', status: 'open', author: 'human' });
    expect(byId.get('t1')).toMatchObject({ block: 'varg' });
    expect(after.files[0]!.text.split('\n')[byId.get('t1')!.anchorLine! - 1]).toContain(
      'edge(pos,base).',
    );
    expect(byId.get('n1')?.block).toBeUndefined();
    // the project still parses as before
    expect(after.blocks.map((b) => b.name)).toEqual(p.blocks.map((b) => b.name));
  });

  it('replies, resolves, starts a round and stamps statuses', () => {
    const p = project();
    const doc = parseNotes(p);
    let text = applyChanges(TEXT, [
      replyEdit(p, doc, 'c1', 'ai', 'Done: base now sits between pos and neg.'),
      statusEdit(doc, 'c1', 'resolved'),
      statusEdit(doc, 'h1', 'resolved'),
    ]);
    let p2 = parseProject(text, 'review.gdg');
    let d2 = parseNotes(p2);
    expect(d2.threads.find((t) => t.id === 'c1')).toMatchObject({ status: 'resolved' });
    expect(d2.threads.find((t) => t.id === 'c1')!.replies[0]!.text).toContain('Done');
    expect(d2.threads.find((t) => t.id === 'h1')!.status).toBe('resolved');
    const round = roundEdit(p2, d2, 'ai', 'Answered #c1.');
    expect(round.round).toBe(2);
    text = applyChanges(text, [round]);
    p2 = parseProject(text, 'review.gdg');
    d2 = parseNotes(p2);
    text = applyChanges(text, [
      stampEdit(
        p2,
        d2,
        new Map([
          ['varg', 'ok'],
          ['col3', 'ok'],
        ]),
      ),
    ]);
    p2 = parseProject(text, 'review.gdg');
    d2 = parseNotes(p2);
    expect(d2.problems).toEqual([]);
    expect(d2.revision).toBe(2);
    expect(d2.checked?.round).toBe(2);
    expect(d2.checked?.entries.get('varg')).toEqual({ status: 'ok', hash: blockHash(p2, 'varg') });
    // a second stamp replaces the first
    text = applyChanges(text, [stampEdit(p2, d2, new Map([['varg', 'error']]))]);
    const d3 = parseNotes(parseProject(text, 'review.gdg'));
    expect(d3.checked?.entries.get('varg')?.status).toBe('error');
    expect(text.match(/%@ checked/g)).toHaveLength(1);
  });
});

describe('notes and checks', () => {
  it('a note never changes a fingerprint or a block hash', async () => {
    const p = project();
    const bare = parseProject(
      TEXT.split('\n')
        .filter((l) => !/^\s*%@/.test(l))
        .join('\n'),
      'review.gdg',
    );
    const fp = (x: typeof p) => checkFingerprint(x, x.byName.get('varg')!, 'v', DEFAULT_LIMITS);
    expect(await fp(p)).toBe(await fp(bare));
    expect(blockHash(p, 'varg')).toBe(blockHash(bare, 'varg'));
  });

  it('the overview compares the stamp with the statuses now', () => {
    const p = project();
    const doc = parseNotes(p);
    const stamped = parseProject(
      applyChanges(TEXT, [stampEdit(p, doc, new Map([['varg', 'error']]))]),
      'review.gdg',
    );
    const edited = parseProject(
      stamped.files[0]!.text.replace('edge(pos,neg).', 'edge(pos,neg). edge(neg,t).'),
      'review.gdg',
    );
    const o = reviewOverview(edited, parseNotes(edited), new Map([['varg', 'ok']]));
    expect(o.round).toBe(1);
    expect(o.entries.find((e) => e.name === 'varg')).toEqual({
      name: 'varg',
      kind: 'gadget',
      before: 'error',
      after: 'ok',
      changed: true,
      added: false,
      removed: false,
    });
    // col3 was stamped without a result and is unchanged
    expect(o.entries.find((e) => e.name === 'col3')).toMatchObject({
      changed: false,
      added: false,
    });
    expect(o.entries.find((e) => e.name === 'col3')!.before).toBeUndefined();
  });

  it('the hand-off lists the threads waiting for the AI and holds the file', () => {
    const p = project();
    const text = handoffPrompt(p, parseNotes(p), new Map([['varg', 'ok']]), 'review.gdg');
    expect(text).toContain('# GadgetLab review, round 2');
    expect(text).toMatch(/## Threads waiting for you\n\n- \*\*#q1\*\*/);
    expect(text).toContain('**#c1** change by human on `varg`');
    expect(text).toContain('- S2: Each clause is an OR of its literals. (not implemented yet)');
    expect(text).toContain('- `varg`: ok');
    expect(text).toContain('```gdg\ngadgetlab 1');
  });
});

describe('ranges and canvas markers (M22)', () => {
  const text = `gadgetlab 1
${COL3.replace('gadgetlab 1\n', '')}
gadget g : col3 {
  ports { a. b. }
  facts {
    node(a; b; x; y).
    %@ highlight #h1 (ai): The path from a to b.
    edge(a,x).
    edge(x,b).
    %@ end #h1
    edge(y,b).
    %@ question #q1 (human): Why y?
    edge(y,a).
  }
}
`;
  it('an end line closes the range of a note', () => {
    const p = parseProject(text, 'r.gdg');
    const doc = parseNotes(p);
    expect(doc.problems).toEqual([]);
    const h1 = doc.threads.find((t) => t.id === 'h1')!;
    const lines = text.split('\n');
    expect(lines[h1.anchorLine! - 1]).toContain('edge(a,x)');
    expect(lines[h1.anchorEnd! - 1]).toContain('edge(x,b)');
    expect(doc.threads.find((t) => t.id === 'q1')!.anchorEnd).toBeUndefined();
  });

  it('marks the elements of the lines a note points at', () => {
    const p = parseProject(text, 'r.gdg');
    const doc = parseNotes(p);
    const facts = [
      { pred: 'edge', args: ['a', 'x'], statements: [1] },
      { pred: 'edge', args: ['x', 'b'], statements: [2] },
      { pred: 'edge', args: ['y', 'b'], statements: [3] },
      { pred: 'edge', args: ['y', 'a'], statements: [4] },
    ];
    // statement indices of the facts block: 0 is node(…); note lines are comments, not statements
    const marks = noteMarkers(p, doc, 'g', facts);
    expect([...marks.keys()].sort()).toEqual(['a', 'b', 'x', 'y']);
    expect(marks.get('x')!.map((t) => t.id)).toEqual(['h1']);
    expect(
      marks
        .get('a')!
        .map((t) => t.id)
        .sort(),
    ).toEqual(['h1', 'q1']);
  });

  it('reports an end without its note', () => {
    const p = parseProject(text.replace('%@ end #h1', '%@ end #h9'), 'r.gdg');
    expect(parseNotes(p).problems.map((x) => x.message)).toEqual([
      'an end of #h9, but no note has that id',
    ]);
  });
});

describe('adding a note on a range (M22)', () => {
  it('writes an end line after the last line of the range', () => {
    const p = parseProject(TEXT, 'review.gdg');
    const doc = parseNotes(p);
    const lines = TEXT.split('\n');
    const first = lines.findIndex((l) => l.includes('edge(t,f).')) + 1;
    const last = lines.findIndex((l) => l.includes('edge(pos,base).')) + 1;
    const c = addNoteEdit(p, doc, {
      kind: 'highlight',
      author: 'human',
      text: 'The whole construction.',
      block: 'varg',
      line: first,
      endLine: last,
    });
    expect(c.extra).toBeDefined();
    const after = parseProject(applyChanges(TEXT, [c, c.extra!]), 'review.gdg');
    const d2 = parseNotes(after);
    expect(d2.problems).toEqual([]);
    const h = d2.threads.find((t) => t.id === c.id)!;
    const out = after.files[0]!.text.split('\n');
    expect(out[h.anchorLine! - 1]).toContain('edge(t,f).');
    expect(out[h.anchorEnd! - 1]).toContain('edge(pos,base).');
  });
});
