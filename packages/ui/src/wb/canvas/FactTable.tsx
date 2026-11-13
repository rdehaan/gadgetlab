// The fact table (spec §8): one tab per predicate, one row per fact, with
// typed cells. It works for any signature and is fully keyboard-driven: Tab
// moves between cells, Enter commits a cell or adds the new row, and the
// arrow keys move between rows. It uses the same edit operations as the
// graph canvas.
import { useMemo, useState } from 'react';
import type { FactBlock, GroundFact, PredDecl, Problem } from '@gadgetlab/core';
import { defaultValue, validValue, ValueInput } from './FactForm';
import { applyOps, select, setMessage, useCanvas } from './state';

const sig = (d: PredDecl) => `${d.name}/${d.args.length}`;

export function FactTable({
  block,
  problem,
  facts,
  editable,
}: {
  block: FactBlock;
  problem: Problem;
  facts: GroundFact[];
  editable: boolean;
}) {
  const tabs = useMemo(
    () => [...problem.instanceSig.map(sig), ...(block.kind === 'gadget' ? ['ports'] : [])],
    [problem, block.kind],
  );
  const [chosen, setTab] = useState(tabs[0] ?? '');
  const tab = tabs.includes(chosen) ? chosen : (tabs[0] ?? '');
  const decl = problem.instanceSig.find((d) => sig(d) === tab);
  const count = (d: PredDecl) =>
    facts.filter((f) => f.pred === d.name && f.args.length === d.args.length).length;

  return (
    <div className="ft" data-testid="fact-table">
      <div className="ft-tabs" role="tablist" aria-label="Predicates">
        {problem.instanceSig.map((d) => (
          <button
            key={sig(d)}
            role="tab"
            aria-selected={tab === sig(d)}
            className={tab === sig(d) ? 'on' : ''}
            onClick={() => setTab(sig(d))}
            data-testid={`ft-tab-${d.name}`}
          >
            {d.name} <span className="muted">{count(d)}</span>
          </button>
        ))}
        {block.kind === 'gadget' && (
          <button
            role="tab"
            aria-selected={tab === 'ports'}
            className={tab === 'ports' ? 'on' : ''}
            onClick={() => setTab('ports')}
            data-testid="ft-tab-ports"
          >
            ports <span className="muted">{block.ports.length}</span>
          </button>
        )}
      </div>
      <div className="ft-body">
        {decl && (
          <PredicateTable
            key={`${block.name}:${tab}`}
            decl={decl}
            problem={problem}
            editable={editable}
            rows={facts.filter((f) => f.pred === decl.name && f.args.length === decl.args.length)}
          />
        )}
        {tab === 'ports' && block.kind === 'gadget' && (
          <PortsTable block={block} problem={problem} facts={facts} editable={editable} />
        )}
      </div>
    </div>
  );
}

function moveRow(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  const cell = (e.target as HTMLElement).closest('td');
  const row = cell?.parentElement;
  if (!cell || !row || (e.target as HTMLElement).tagName === 'SELECT') return;
  const k = [...row.children].indexOf(cell);
  const next = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
  const target = next?.children[k]?.querySelector<HTMLElement>('input, select, button');
  if (target) {
    e.preventDefault();
    target.focus();
  }
}

function PredicateTable({
  decl,
  problem,
  rows,
  editable,
}: {
  decl: PredDecl;
  problem: Problem;
  rows: GroundFact[];
  editable: boolean;
}) {
  const selectedFacts = useCanvas((s) => s.selectedFacts);
  const blank = () => decl.args.map((sort) => defaultValue(problem, sort));
  const [draft, setDraft] = useState<string[]>(blank);
  /** Cells being typed in: fact key and argument to text. */
  const [editing, setEditing] = useState<Record<string, string>>({});
  const valid = (args: string[]) => args.every((v, k) => validValue(problem, decl.args[k]!, v));

  const commit = (f: GroundFact, k: number) => {
    const id = `${f.key}#${k}`;
    const v = editing[id];
    if (v === undefined) return;
    const rest = { ...editing };
    delete rest[id];
    setEditing(rest);
    if (v.trim() === f.args[k]) return;
    if (!validValue(problem, decl.args[k]!, v)) {
      setMessage(`\`${v}\` is not a value of sort ${decl.args[k]}.`);
      return;
    }
    const args = f.args.map((a, i) => (i === k ? v.trim() : a));
    applyOps([{ op: 'replace', fact: f.key, by: `${decl.name}(${args.join(',')})` }]);
  };

  const add = () => {
    if (!valid(draft)) return;
    if (applyOps([{ op: 'add', facts: [`${decl.name}(${draft.map((v) => v.trim()).join(',')})`] }]))
      setDraft(decl.args.map((sort, k) => (sort === 'elem' ? '' : draft[k]!)));
  };

  return (
    <table className="wb-table ft-table" onKeyDown={moveRow}>
      <thead>
        <tr>
          {decl.args.map((sort, k) => (
            <th key={k}>
              {sort} <span className="muted">{k + 1}</span>
            </th>
          ))}
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((f) => (
          <tr
            key={f.key}
            className={selectedFacts.includes(f.key) ? 'selected' : ''}
            data-testid={`ft-row-${f.key}`}
            onFocus={() => select([], [f.key])}
          >
            {f.args.map((a, k) => (
              <td
                key={k}
                onBlur={() => commit(f, k)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit(f, k);
                }}
              >
                <ValueInput
                  problem={problem}
                  sort={decl.args[k]!}
                  label={`${f.key}, argument ${k + 1}`}
                  value={editing[`${f.key}#${k}`] ?? a}
                  disabled={!editable || f.derived}
                  onChange={(v) => {
                    if (decl.args[k] !== 'int' && decl.args[k] !== 'elem') {
                      // a choice commits at once
                      const args = f.args.map((x, i) => (i === k ? v : x));
                      applyOps([
                        { op: 'replace', fact: f.key, by: `${decl.name}(${args.join(',')})` },
                      ]);
                    } else setEditing({ ...editing, [`${f.key}#${k}`]: v });
                  }}
                />
              </td>
            ))}
            <td>
              {f.derived ? (
                <span title="Comes from a rule; use Materialise on the graph view to edit it">
                  🔒
                </span>
              ) : (
                <button
                  className="link"
                  disabled={!editable}
                  aria-label={`Delete ${f.key}`}
                  onClick={() => applyOps([{ op: 'remove', facts: [f.key] }])}
                >
                  ✕
                </button>
              )}
            </td>
          </tr>
        ))}
        {editable && (
          <tr className="ft-new" data-testid="ft-new">
            {decl.args.map((sort, k) => (
              <td
                key={k}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') add();
                }}
              >
                <ValueInput
                  problem={problem}
                  sort={sort}
                  label={`New ${decl.name}, argument ${k + 1}`}
                  value={draft[k]!}
                  onChange={(v) => setDraft(draft.map((x, i) => (i === k ? v : x)))}
                />
              </td>
            ))}
            <td>
              <button onClick={add} disabled={!valid(draft)} data-testid="ft-add">
                Add
              </button>
            </td>
          </tr>
        )}
        {!editable && rows.length === 0 && (
          <tr>
            <td colSpan={decl.args.length + 1} className="muted">
              No facts.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function PortsTable({
  block,
  problem,
  facts,
  editable,
}: {
  block: Extract<FactBlock, { kind: 'gadget' }>;
  problem: Problem;
  facts: GroundFact[];
  editable: boolean;
}) {
  const elements = useMemo(() => {
    const ids = new Set<string>();
    for (const f of facts) {
      const d = problem.instanceSig.find(
        (x) => x.name === f.pred && x.args.length === f.args.length,
      );
      d?.args.forEach((sort, k) => {
        if (sort === 'elem') ids.add(f.args[k]!);
      });
    }
    for (const p of block.ports) ids.add(p.key);
    return [...ids];
  }, [facts, problem, block]);
  const ports = new Set(block.ports.map((p) => p.key));
  return (
    <table className="wb-table ft-table" onKeyDown={moveRow}>
      <thead>
        <tr>
          <th>element</th>
          <th>port</th>
        </tr>
      </thead>
      <tbody>
        {elements.map((id) => (
          <tr key={id}>
            <td>
              <code>{id}</code>
            </td>
            <td>
              <input
                type="checkbox"
                aria-label={`${id} is a port`}
                checked={ports.has(id)}
                disabled={!editable}
                onChange={() => applyOps([{ op: 'port', element: id, on: !ports.has(id) }])}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
