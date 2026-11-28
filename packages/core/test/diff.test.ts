// The line diff of the review loop (M22).
import { describe, expect, it } from 'vitest';
import { diffHunks, diffLines } from '../src/index';

describe('diffLines', () => {
  it('aligns kept, removed and added lines with their numbers', () => {
    const d = diffLines('a\nb\nc\nd', 'a\nc\nx\nd');
    expect(d).toEqual([
      { kind: 'same', text: 'a', old: 1, new: 1 },
      { kind: 'del', text: 'b', old: 2 },
      { kind: 'same', text: 'c', old: 3, new: 2 },
      { kind: 'add', text: 'x', new: 3 },
      { kind: 'same', text: 'd', old: 4, new: 4 },
    ]);
  });

  it('gives no changes for equal texts', () => {
    expect(diffLines('x\ny', 'x\ny').every((l) => l.kind === 'same')).toBe(true);
    expect(diffHunks('x\ny', 'x\ny')).toEqual([]);
  });
});

describe('diffHunks', () => {
  it('folds unchanged runs down to the context around each change', () => {
    const old = Array.from({ length: 20 }, (_, k) => `l${k + 1}`).join('\n');
    const changed = old.replace('l5', 'L5').replace('l15', 'L15');
    const h = diffHunks(old, changed, 1);
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ oldStart: 4, newStart: 4 });
    expect(h[0]!.lines.map((l) => `${l.kind}:${l.text}`)).toEqual([
      'same:l4',
      'del:l5',
      'add:L5',
      'same:l6',
    ]);
    expect(h[1]!.oldStart).toBe(14);
  });
});
