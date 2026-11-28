// A line diff (M22): what the AI changed between the version the author
// handed off and the one it returned. Longest common subsequence over lines,
// with unchanged runs folded down to a few lines of context.

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
  /** Line numbers in the old and the new text (1-based); absent on the side the line is not in. */
  old?: number;
  new?: number;
}

export interface DiffHunk {
  /** The first line of the hunk in the old and the new text. */
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

/** The lines of `a` and `b` aligned: every line of each, as kept, removed or added. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  // trim the common head and tail: most edits are local
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (
    tail < x.length - head &&
    tail < y.length - head &&
    x[x.length - 1 - tail] === y[y.length - 1 - tail]
  )
    tail++;
  const xs = x.slice(head, x.length - tail);
  const ys = y.slice(head, y.length - tail);
  const n = xs.length;
  const m = ys.length;
  if (n * m > 4_000_000) {
    // too large to align: the middle as removed, then added
    const out: DiffLine[] = [];
    for (let k = 0; k < head; k++) out.push({ kind: 'same', text: x[k]!, old: k + 1, new: k + 1 });
    xs.forEach((t, k) => out.push({ kind: 'del', text: t, old: head + k + 1 }));
    ys.forEach((t, k) => out.push({ kind: 'add', text: t, new: head + k + 1 }));
    for (let k = 0; k < tail; k++)
      out.push({
        kind: 'same',
        text: x[x.length - tail + k]!,
        old: x.length - tail + k + 1,
        new: y.length - tail + k + 1,
      });
    return out;
  }
  // LCS lengths, row by row from the end
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i]![j] =
        xs[i] === ys[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  for (let k = 0; k < head; k++) out.push({ kind: 'same', text: x[k]!, old: k + 1, new: k + 1 });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && xs[i] === ys[j]) {
      out.push({ kind: 'same', text: xs[i]!, old: head + i + 1, new: head + j + 1 });
      i++;
      j++;
    } else if (i < n && (j >= m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      // removed lines before added ones, as diffs are read
      out.push({ kind: 'del', text: xs[i]!, old: head + i + 1 });
      i++;
    } else {
      out.push({ kind: 'add', text: ys[j]!, new: head + j + 1 });
      j++;
    }
  }
  for (let k = 0; k < tail; k++) {
    const o = x.length - tail + k;
    const nn = y.length - tail + k;
    out.push({ kind: 'same', text: x[o]!, old: o + 1, new: nn + 1 });
  }
  return out;
}

/** The changed lines, in hunks with `context` unchanged lines around each change. */
export function diffHunks(a: string, b: string, context = 2): DiffHunk[] {
  const lines = diffLines(a, b);
  const changed = lines.map((l) => l.kind !== 'same');
  const keep = changed.map((_, k) => {
    for (let d = -context; d <= context; d++) if (changed[k + d]) return true;
    return false;
  });
  const hunks: DiffHunk[] = [];
  let cur: DiffHunk | undefined;
  lines.forEach((l, k) => {
    if (!keep[k]) {
      cur = undefined;
      return;
    }
    if (!cur) {
      cur = { oldStart: l.old ?? 0, newStart: l.new ?? 0, lines: [] };
      hunks.push(cur);
    }
    cur.lines.push(l);
  });
  return hunks;
}
