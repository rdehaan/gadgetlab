// The evidence of a failing check, as a few lines of plain text (M25): what
// the hand-off gives an AI about each refuted check, so that an AI in a chat,
// which cannot run the checks, sees why a check fails and not only that it
// does. A property gives its counterexample, a contract or `implement` the
// rows that differ, a composite the rows only one side has, and a test its
// first failing instances with their failures.
import type { ObjectReport } from './check';
import { failureLabel } from './testrun';

/** How many failing rows or instances the evidence shows per check. */
const SHOWN = 3;

function rows(title: string, list: string[][], ports: string[] | undefined): string[] {
  if (!list.length) return [];
  const show = (r: string[]) =>
    ports && ports.length === r.length
      ? r.map((v, k) => `${ports[k]}=${v}`).join(' ')
      : r.join(' ');
  return [
    `${title} (${list.length}):`,
    ...list.slice(0, SHOWN).map((r) => `  ${show(r)}`),
    ...(list.length > SHOWN ? [`  … and ${list.length - SHOWN} more`] : []),
  ];
}

/** The evidence of one check that failed (refuted or error); empty for a check that holds. */
export function evidenceLines(o: ObjectReport): string[] {
  if (o.status !== 'refuted' && o.status !== 'error') return [];
  const out: string[] = [];
  if (o.message) out.push(o.message);
  const ports = o.relation?.ports ?? Object.values(o.sides ?? {})[0]?.ports;
  for (const b of o.bindings ?? []) {
    const cex = b.counterexample;
    if (!cex) continue;
    const where = [
      b.side ? `${b.side} side` : '',
      ...Object.entries(b.params).map(([k, v]) => `${k} = ${v}`),
    ]
      .filter(Boolean)
      .join(', ');
    out.push(
      `${where ? `${where}: ` : ''}${cex.binding.length ? `false at ${cex.binding.map((x) => `${x.variable} = ${x.value}`).join(', ')}` : 'false'}:`,
    );
    for (const q of cex.queries) {
      out.push(`  ${q.query} is ${q.value}`);
      if (q.witness) out.push(`    witness: ${q.witness.join(' ') || '(no atoms)'}`);
    }
  }
  const diff = o.contract?.diff;
  if (diff && o.status === 'refuted') {
    if (o.contract!.mode !== 'complete')
      out.push(...rows('realisable but not allowed', diff.notAllowed, ports));
    if (o.contract!.mode !== 'sound')
      out.push(...rows('allowed but not realisable', diff.notRealisable, ports));
  }
  if (o.refinement) {
    out.push(...rows('only in the abstract relation', o.refinement.onlyAbstract, ports));
    out.push(...rows('only in the concrete relation', o.refinement.onlyConcrete, ports));
  }
  const bad = (o.test?.rows ?? []).filter((r) => r.outcome === 'fail' || r.outcome === 'error');
  for (const r of bad.slice(0, SHOWN)) {
    out.push(
      `instance ${r.index + 1}${r.name ? ` (${r.name})` : ''}: ${r.facts.map((f) => `${f}.`).join(' ')}`,
    );
    for (const f of r.failures) {
      out.push(`  ${failureLabel(f.kind)}${f.level ? ` (${f.level})` : ''}: ${f.message}`);
      if (f.input) out.push(`    witness: ${f.input.join(' ') || '(empty)'}`);
      if (f.derived) out.push(`    derived: ${f.derived.join(' ') || '(nothing)'}`);
    }
  }
  if (bad.length > SHOWN) out.push(`… and ${bad.length - SHOWN} more failing instances`);
  return out;
}
