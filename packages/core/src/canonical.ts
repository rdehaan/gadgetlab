// Instances up to renaming (M21, the test option `up to renaming.`): a
// canonical form of a fact set under renamings of its elements, so that a
// family keeps one instance per class.
//
// Elements are first split into classes by colour refinement (the facts an
// element occurs in, by predicate, position and the other arguments' values
// and colours, refined until stable). The canonical form is then the
// lexicographically smallest fact list over all renamings that respect the
// classes, with elements named `e1`, `e2`, … in class order. When the
// classes leave more than `limit` renamings to try, the refined colouring
// alone is used as the key: equal instances still get equal keys, but two
// different instances may too (rarely, for very regular ones), and the
// result says it was approximate. A predicate that the problem's view draws
// as an undirected link, such as `edge(X,Y)`, is read without its direction:
// `edge(a,b)` and `edge(b,a)` are the same fact here.
import type { Problem } from './model';
import { parseTerm, showTerm, type Term } from './term';
import { viewOf } from './view';

type Fun = Extract<Term, { t: 'fun' }>;

export interface Canonical {
  key: string;
  /** False when the refined colouring stood in for the exact form. */
  exact: boolean;
}

interface Fact {
  name: string;
  /** Per argument: an element (by index) or a fixed value. */
  args: ({ e: number } | { v: string })[];
}

/** The canonical key of a fact set over a problem's instance signature. */
export function canonicalForm(problem: Problem, facts: string[], limit = 5040): Canonical {
  const elements: string[] = [];
  const index = new Map<string, number>();
  const parsed: Fact[] = facts.map((f) => {
    const t = parseTerm(f) as Fun;
    const decl = problem.instanceSig.find(
      (d) => d.name === t.name && d.args.length === t.args.length,
    );
    return {
      name: t.name,
      args: t.args.map((a, k) => {
        if (decl?.args[k] !== 'elem') return { v: showTerm(a) };
        const s = showTerm(a);
        if (!index.has(s)) {
          index.set(s, elements.length);
          elements.push(s);
        }
        return { e: index.get(s)! };
      }),
    };
  });
  const n = elements.length;
  // undirected links: the two positions of the link are interchangeable
  const sym = new Map<string, [number, number]>();
  for (const [key, rule] of viewOf(problem).rules)
    if (rule.kind === 'link' && !rule.directed) sym.set(key, [rule.from, rule.to]);
  const symOf = (f: Fact) => sym.get(`${f.name}/${f.args.length}`);
  const posLabel = (f: Fact, k: number) => {
    const s2 = symOf(f);
    return s2 && (k === s2[0] || k === s2[1]) ? 'u' : String(k);
  };
  // colour refinement
  let colour: string[] = new Array<string>(n).fill('');
  for (let round = 0; round <= n; round++) {
    const sig: string[][] = Array.from({ length: n }, () => []);
    for (const f of parsed) {
      f.args.forEach((a, k) => {
        if (!('e' in a)) return;
        const s2 = symOf(f);
        const parts = f.args.map((b, j) => (j === k ? '*' : 'e' in b ? `#${colour[b.e]}` : b.v));
        // an undirected link reads the same from either end: put this end first
        if (s2 && k === s2[1]) {
          const t = parts[s2[0]]!;
          parts[s2[0]] = parts[s2[1]]!;
          parts[s2[1]] = t;
        }
        const shape = parts.join(',');
        sig[a.e]!.push(`${f.name}@${posLabel(f, k)}(${shape})`);
      });
    }
    const raw = sig.map((s, e) => `${colour[e]}|${s.sort().join(';')}`);
    const names = [...new Set(raw)].sort();
    const next = raw.map((r) => String(names.indexOf(r)));
    const stable = new Set(next).size === new Set(colour).size;
    colour = next;
    if (stable && round > 0) break;
  }
  // classes in colour order
  const byColour = new Map<string, number[]>();
  for (let e = 0; e < n; e++) {
    const c = colour[e]!;
    if (!byColour.has(c)) byColour.set(c, []);
    byColour.get(c)!.push(e);
  }
  const classes = [...byColour.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, members]) => members);
  let count = 1;
  for (const c of classes) {
    for (let k = 2; k <= c.length; k++) count *= k;
    if (count > limit) break;
  }
  const render = (name: (e: number) => string) =>
    parsed
      .map((f) => {
        if (!f.args.length) return f.name;
        const out = f.args.map((a) => ('e' in a ? name(a.e) : a.v));
        const s2 = symOf(f);
        if (s2 && out[s2[0]]! > out[s2[1]]!) {
          const t = out[s2[0]]!;
          out[s2[0]] = out[s2[1]]!;
          out[s2[1]] = t;
        }
        return `${f.name}(${out.join(',')})`;
      })
      .sort()
      .join(' ');
  if (count > limit) {
    // the refined colouring as the key: equal for renamed instances
    return { key: render((e) => `c${colour[e]}`), exact: false };
  }
  // the smallest rendering over the renamings within classes
  let best: string | undefined;
  const name = new Array<string>(n);
  let next = 1;
  const permute = (ci: number) => {
    if (ci === classes.length) {
      const r = render((e) => name[e]!);
      if (best === undefined || r < best) best = r;
      return;
    }
    const members = classes[ci]!;
    const start = next;
    const used = new Array<boolean>(members.length).fill(false);
    const order: number[] = [];
    const rec = () => {
      if (order.length === members.length) {
        order.forEach((e, k) => (name[e] = `e${start + k}`));
        next = start + members.length;
        permute(ci + 1);
        next = start;
        return;
      }
      for (let k = 0; k < members.length; k++) {
        if (used[k]) continue;
        used[k] = true;
        order.push(members[k]!);
        rec();
        order.pop();
        used[k] = false;
      }
    };
    rec();
  };
  permute(0);
  return { key: best ?? '', exact: true };
}
