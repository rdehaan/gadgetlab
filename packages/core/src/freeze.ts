// "Freeze as contract" (spec §4, "Freezing a relation"): writes a gadget's
// current relation into an exact `table` contract. From then on, an edit
// that changes the relation refutes the contract.
import type { Project } from './model';
import type { Relation } from './relation';

export interface FrozenContract {
  /** The contract's name, free in the project. */
  name: string;
  /** The block text, without leading or trailing blank lines. */
  text: string;
  /** Where to insert it in the gadget's file: just after the gadget block. */
  file: string;
  offset: number;
}

/** A block name not used in the project: `base`, else `base_2`, `base_3`, … */
export function freeName(project: Project, base: string): string {
  if (!project.byName.has(base)) return base;
  for (let k = 2; ; k++) if (!project.byName.has(`${base}_${k}`)) return `${base}_${k}`;
}

/** The text of a `table` body for the given rows (spec §3, "Table syntax"). */
export function tableBody(rows: string[][], indent = '    '): string {
  return rows.map((r) => `${indent}${r.length ? r.join(' ') : 'empty'}.`).join('\n');
}

export function freezeContract(
  project: Project,
  gadgetName: string,
  relation: Relation,
  name?: string,
): FrozenContract {
  const g = project.byName.get(gadgetName);
  if (!g || g.kind !== 'gadget') throw new Error(`no gadget named \`${gadgetName}\``);
  const n = name ?? freeName(project, `${gadgetName}_frozen`);
  const body = relation.rows.length ? `\n${tableBody(relation.rows)}\n  ` : ' ';
  const text = [
    `% frozen from the relation of ${gadgetName} (${relation.rows.length} row${relation.rows.length === 1 ? '' : 's'})`,
    `contract ${n} on ${gadgetName} exact {`,
    `  table {${body}}`,
    `}`,
  ].join('\n');
  return { name: n, text, file: g.file.name, offset: g.span.end };
}
