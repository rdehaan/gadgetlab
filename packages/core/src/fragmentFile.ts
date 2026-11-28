// Fragment files (spec §10, Import and export): one problem, instance or
// gadget written out as an ordinary `.gdg` file, and read back into another
// project. A gadget takes its properties and contracts with it. Name clashes
// are reported, not resolved: the caller asks the user and calls again.
import { applyChanges, freshName, type TextChange } from './edits';
import type { Block, Project, Ref } from './model';
import { parseFile } from './parser';
import { SourceFile } from './source';
import { FORMAT_VERSION } from './version';

export class FragmentError extends Error {}

export interface FragmentFile {
  /** A file name for the fragment, such as `or2.gdg`. */
  fileName: string;
  text: string;
  /** The names of the blocks written, the requested one first. */
  blocks: string[];
}

/** The text of a block, with the comment lines directly above it. */
function blockText(b: Block): string {
  const text = b.file.text;
  let start = b.span.start;
  // walk back over whole comment lines that touch the block
  for (;;) {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    if (text.slice(lineStart, start).trim() !== '' || lineStart === 0) break;
    const prevStart = text.lastIndexOf('\n', lineStart - 2) + 1;
    const prev = text.slice(prevStart, lineStart - 1);
    if (!/^\s*%(?!\*)/.test(prev)) break;
    start = prevStart;
  }
  return text.slice(start, b.span.end);
}

/** True for the kinds that can be exported as a fragment. */
export function isExportable(b: Block): boolean {
  return b.kind === 'problem' || b.kind === 'instance' || b.kind === 'gadget';
}

/**
 * Writes one problem, instance or gadget as a fragment file. Blocks it
 * depends on (a gadget's problem, the children of a composite) are not
 * included: the importing project must have them.
 */
export function exportFragment(project: Project, name: string): FragmentFile {
  const block = project.byName.get(name);
  if (!block) throw new FragmentError(`there is no block named \`${name}\``);
  if (!isExportable(block)) {
    throw new FragmentError(
      `\`${name}\` is a ${block.kind}; only problems, instances and gadgets are exported as fragments`,
    );
  }
  const blocks: Block[] = [block];
  if (block.kind === 'gadget') {
    for (const b of project.blocks) {
      if ((b.kind === 'property' || b.kind === 'contract') && b.gadget.name === name) {
        blocks.push(b);
      }
    }
  }
  return {
    fileName: `${name}.gdg`,
    text: `gadgetlab ${FORMAT_VERSION}\n\n${blocks.map(blockText).join('\n\n')}\n`,
    blocks: blocks.map((b) => b.name),
  };
}

export interface FragmentClash {
  name: string;
  kind: Block['kind'];
  /** A free name the block could take instead. */
  suggestion: string;
}

export type FragmentImport =
  | { clashes: FragmentClash[] }
  | {
      /** One change to the root file: the blocks appended at its end. */
      change: TextChange;
      /** The names of the blocks added, after renaming. */
      added: string[];
      /** The names of the fragment's blocks that were left out. */
      skipped: string[];
    };

/** The named blocks of a fragment file; `implement` statements have no name of their own. */
function named(b: Block): boolean {
  return b.kind !== 'implement';
}

/** The references in a block's header to other blocks. */
function headerRefs(b: Block): Ref[] {
  switch (b.kind) {
    case 'problem':
      return [];
    case 'instance':
    case 'gadget':
      return [b.problem];
    case 'contract':
    case 'property':
      return [b.gadget];
    case 'implement':
      return [b.stub, b.gadget];
    case 'reduction':
      return [b.source, b.target];
    case 'test':
      return [b.reduction, ...(b.instancesFrom ?? [])];
    case 'synthesis':
      return [b.problem];
    case 'generator':
      return [];
  }
}

/**
 * Reads a fragment file into the project. `decisions` maps a block name of
 * the fragment to its new name, or to `null` to leave the block out. A
 * skipped gadget takes the fragment's properties and contracts on it along.
 * While a name still clashes, the result lists the clashes and changes
 * nothing. Renaming rewrites the block's name and the references to it in the
 * headers of the fragment's other blocks; names inside bodies (such as
 * `place` facts) are left as written.
 */
export function importFragment(
  project: Project,
  fragmentText: string,
  decisions: Readonly<Record<string, string | null>> = {},
): FragmentImport {
  const root = project.files[0];
  if (!root) throw new FragmentError('the project has no file to import into');
  const parsed = parseFile(new SourceFile('fragment.gdg', fragmentText));
  const errors = parsed.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) {
    const d = errors[0]!;
    throw new FragmentError(`the fragment does not parse (line ${d.line}): ${d.message}`);
  }
  if (parsed.includes.length > 0) {
    throw new FragmentError('a fragment file cannot contain `include` statements');
  }
  if (parsed.blocks.length === 0) throw new FragmentError('the fragment file holds no blocks');

  const skippedNames = new Set(
    parsed.blocks.filter((b) => named(b) && decisions[b.name] === null).map((b) => b.name),
  );
  const keep = parsed.blocks.filter((b) => {
    if (named(b) && skippedNames.has(b.name)) return false;
    if (b.kind === 'property' || b.kind === 'contract') return !skippedNames.has(b.gadget.name);
    if (b.kind === 'implement') return !skippedNames.has(b.stub.name);
    return true;
  });
  const skipped = parsed.blocks.filter((b) => named(b) && !keep.includes(b)).map((b) => b.name);

  const newName = (name: string) => {
    const d = decisions[name];
    return typeof d === 'string' ? d : name;
  };
  for (const [from, to] of Object.entries(decisions)) {
    if (typeof to === 'string' && !/^[a-z][A-Za-z0-9_]*$/.test(to)) {
      throw new FragmentError(
        `\`${to}\` is not a block name (the new name for \`${from}\`): names start with a lower-case letter and use letters, digits and \`_\``,
      );
    }
  }

  const taken = new Set(project.byName.keys());
  for (const b of parsed.blocks) if (named(b)) taken.add(b.name);
  for (const d of Object.values(decisions)) if (typeof d === 'string') taken.add(d);
  const clashes: FragmentClash[] = [];
  const used = new Set(project.byName.keys());
  for (const b of keep) {
    if (!named(b)) continue;
    const name = newName(b.name);
    if (used.has(name)) {
      const suggestion = freshName(`${b.name}_`, taken);
      taken.add(suggestion);
      clashes.push({ name: b.name, kind: b.kind, suggestion });
    }
    used.add(name);
  }
  if (clashes.length > 0) return { clashes };

  const renamed = new Map<string, string>();
  for (const b of keep)
    if (named(b) && newName(b.name) !== b.name) renamed.set(b.name, newName(b.name));
  const texts = keep.map((b) => {
    const start = b.span.start;
    const changes: TextChange[] = [];
    if (named(b) && renamed.has(b.name)) {
      changes.push({
        from: b.nameSpan.start - start,
        to: b.nameSpan.end - start,
        insert: renamed.get(b.name)!,
      });
    }
    for (const r of headerRefs(b)) {
      const to = renamed.get(r.name);
      if (to !== undefined) {
        changes.push({ from: r.span.start - start, to: r.span.end - start, insert: to });
      }
    }
    const own = blockText(b);
    const lead = own.length - (b.span.end - b.span.start);
    return applyChanges(
      own,
      changes.map((c) => ({ ...c, from: c.from + lead, to: c.to + lead })),
    );
  });
  if (texts.length === 0) {
    return {
      change: { from: root.text.length, to: root.text.length, insert: '' },
      added: [],
      skipped,
    };
  }
  const end = root.text.length;
  const sep =
    root.text.endsWith('\n\n') || end === 0 ? '' : root.text.endsWith('\n') ? '\n' : '\n\n';
  return {
    change: { from: end, to: end, insert: `${sep}${texts.join('\n\n')}\n` },
    added: keep.filter(named).map((b) => newName(b.name)),
    skipped,
  };
}
