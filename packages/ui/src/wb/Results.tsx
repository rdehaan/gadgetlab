// The results panel (spec §8, "Results panel for a gadget"): it follows the
// active tab. For a concrete gadget, or a property or contract on one: the
// relation table with projection, filters and the input/output view; the
// properties and contracts with status, time, a run button, counterexamples
// and contract diffs; freeze-as-contract; and the assembled programs.
import { useMemo, useState } from 'react';
import {
  columnKey,
  exportObject,
  freezeContract,
  ioView,
  relationView,
  tableRowAtoms,
  targetGadget,
  type BindingReport,
  type ContractDiff,
  type Counterexample,
  type ObjectReport,
  type ObjectState,
  type RelationTable,
  statusLabel,
  parseNotes,
  explainQuery,
  explainRow,
  type Explanation,
} from '@gadgetlab/core';
import { NotesPanel, waitingForAuthor } from './Notes';
import {
  paintAtoms,
  paintRow,
  selectIn,
  setCompMode,
  stepWitness,
  useCanvas,
} from './canvas/state';
import { CodeView } from './CodeView';
import { StatusBadge } from './StatusBadge';
import { ReductionPanel, TestPanel } from './TestResults';
import { SynthesisPanel } from './Synthesis';
import { GeneratorPanel } from './Families';
import {
  download,
  engineFor,
  getEditorBridge,
  getScheduler,
  log,
  openHelp,
  openTab,
  runChecks,
  setSide,
  useWb,
} from './store';

export function Results() {
  const side = useWb((s) => s.side);
  const active = useWb((s) => s.active);
  const project = useWb((s) => s.project);
  const objects = useWb((s) => s.snap.objects);
  const byName = useMemo(() => new Map(objects.map((o) => [o.name, o])), [objects]);
  const b = active ? project.byName.get(active) : undefined;
  const g = b ? targetGadget(project, b) : undefined;

  let body: React.ReactNode;
  if (!active) {
    body = <p className="muted">Select a gadget, property or contract to see its results.</p>;
  } else if (!b) {
    body = (
      <p className="muted">
        <code>{active}</code> is not in the project as parsed now. Fix the syntax errors, or pick
        another object.
      </p>
    );
  } else if (b.kind === 'synthesis') {
    body = <SynthesisPanel block={b} />;
  } else if (b.kind === 'generator') {
    body = <GeneratorPanel block={b} />;
  } else if (b.kind === 'test') {
    body = <TestPanel test={b} state={byName.get(b.name)} />;
  } else if (b.kind === 'reduction') {
    body = <ReductionPanel red={b} state={byName.get(b.name)} />;
  } else if (b.kind === 'implement') {
    body = <ImplementPanel state={byName.get(b.name)} name={b.name} />;
  } else if (g) {
    const claims = project.blocks.filter(
      (x) =>
        ((x.kind === 'property' || x.kind === 'contract') && x.gadget.name === g.name) ||
        (x.kind === 'implement' && x.stub.name === g.name),
    );
    const st = byName.get(g.name);
    body = (
      <>
        <GadgetHeader state={st} name={g.name} kind={st?.kind ?? g.variant} />
        {g.variant === 'composite' ? (
          <CompositeRelations state={st} gadget={g.name} />
        ) : (
          <RelationPanel
            state={st}
            gadget={g.name}
            paintable={g.variant === 'concrete'}
            freezable={g.variant === 'concrete'}
          />
        )}
        <section className="wb-section" aria-label="Properties and contracts">
          <h3>
            Properties and contracts <HelpIcon page="guide/properties" />
          </h3>
          {claims.length === 0 && (
            <p className="muted small">
              None yet. Write a <code>property … on {g.name}</code> block, or freeze the relation as
              a contract.
            </p>
          )}
          <ul className="wb-claims">
            {claims.map((c) => (
              <Claim
                key={c.name}
                state={byName.get(c.name)}
                name={c.name}
                gadget={g.name}
                focused={c.name === active}
              />
            ))}
          </ul>
        </section>
      </>
    );
  } else {
    const st = byName.get(b.name);
    // known answers (M14): an instance's own, or every one of a problem, with its tests
    const problemName =
      b.kind === 'problem' ? b.name : b.kind === 'instance' ? b.problem.name : undefined;
    const known = problemName
      ? project.blocks.filter(
          (x) =>
            (x.kind === 'instance' &&
              x.expect &&
              (b.kind === 'problem' ? x.problem.name === problemName : x.name === b.name)) ||
            (b.kind === 'problem' && x.kind === 'test' && x.reduction.name === problemName),
        )
      : [];
    const hasReference = b.kind === 'problem' && b.subs.some((x) => x.name === 'reference');
    body = (
      <>
        <h2 className="wb-results-title">
          {b.name} <span className="muted small">{st?.kind ?? b.kind}</span>{' '}
          {st && <StatusBadge state={st} />}
        </h2>
        <p className="muted small">
          {st?.note ??
            (b.kind === 'instance' && b.expect
              ? 'Its known answer is checked on every edit, like a property.'
              : b.kind === 'problem' || b.kind === 'instance'
                ? `${b.kind === 'instance' ? 'An instance' : 'A problem'} has no check of its own${b.kind === 'instance' ? '. Solve it on the canvas, feed it to a reduction or a test, or state its answer with expect yes. or expect no.' : '; its gadgets, known answers and tests are checked.'}`
                : 'Nothing to show for this object yet.')}
        </p>
        {problemName && (
          <section className="wb-section" aria-label="Known answers" data-testid="known-answers">
            <h3>
              Known answers and tests <HelpIcon page="guide/trust" />
            </h3>
            {known.length === 0 && (
              <p className="muted small">
                None yet. Add <code>expect yes.</code>, <code>expect no.</code> or{' '}
                <code>expect count N.</code> to an instance of {problemName}
                {b.kind === 'problem'
                  ? hasReference
                    ? `, or write a test on ${problemName}.`
                    : `, or give ${problemName} a reference { … } and write a test on it.`
                  : '.'}
              </p>
            )}
            <ul className="wb-claims">
              {known.map((c) =>
                c.kind === 'test' ? (
                  <li key={c.name} className="wb-claim" data-testid={`claim-${c.name}`}>
                    <div className="wb-claim-head">
                      <button className="wb-link" onClick={() => openTab(c.name, true)}>
                        {c.name}
                      </button>
                      <span className="muted small">test on {problemName}</span>
                      {byName.get(c.name) && <StatusBadge state={byName.get(c.name)!} />}
                    </div>
                  </li>
                ) : (
                  <Claim
                    key={c.name}
                    state={byName.get(c.name)}
                    name={c.name}
                    gadget={c.name}
                    focused={c.name === active}
                  />
                ),
              )}
            </ul>
          </section>
        )}
        {b.readOnly && (
          <CodeView
            text={b.file.text.slice(b.span.start, b.span.end)}
            label={`${b.name} (read-only)`}
          />
        )}
      </>
    );
  }
  return (
    <aside className="wb-results" aria-label="Results" data-testid="results">
      <SideTabs />
      {side === 'notes' ? <NotesPanel /> : body}
    </aside>
  );
}

/** Results or review notes (M19): the notes tab shows how many threads wait for the author. */
function SideTabs() {
  const side = useWb((s) => s.side);
  const project = useWb((s) => s.project);
  const waiting = useMemo(
    () => parseNotes(project).threads.filter(waitingForAuthor).length,
    [project],
  );
  return (
    <div className="wb-side-tabs" role="tablist" aria-label="Right panel">
      <button
        role="tab"
        aria-selected={side === 'results'}
        className={side === 'results' ? 'active' : ''}
        onClick={() => setSide('results')}
        data-testid="side-results"
      >
        Results
      </button>
      <button
        role="tab"
        aria-selected={side === 'notes'}
        className={side === 'notes' ? 'active' : ''}
        onClick={() => setSide('notes')}
        data-testid="side-notes"
        title="Review notes: the threads between you and an AI"
      >
        Notes
        {waiting > 0 && (
          <span className="wb-count" aria-label={`${waiting} waiting for you`}>
            {waiting}
          </span>
        )}
      </button>
    </div>
  );
}

export function HelpIcon({ page }: { page: string }) {
  return (
    <button
      className="wb-help-icon"
      aria-label="Help on this panel"
      title="Help"
      onClick={() => openHelp(page)}
    >
      ?
    </button>
  );
}

function GadgetHeader({
  state,
  name,
  kind,
}: {
  state: ObjectState | undefined;
  name: string;
  kind: string;
}) {
  return (
    <>
      <h2 className="wb-results-title">
        {name} <span className="muted small">{kind === 'concrete' ? 'gadget' : kind}</span>{' '}
        {state && <StatusBadge state={state} />}
      </h2>
      {state?.current && state.report?.message && kind !== 'gadget' && (
        <p className="small" data-testid="gadget-message">
          {state.report.message}
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Composites: the relation of each side, and the refinement check (spec §5)

function CompositeRelations({ state, gadget }: { state: ObjectState | undefined; gadget: string }) {
  const sides = state?.report?.sides ?? {};
  const names = (['abstract', 'concrete'] as const).filter((k) => sides[k]);
  const [side, setSide] = useState<'abstract' | 'concrete' | null>(null);
  const shown = side && sides[side] ? side : (names[0] ?? null);
  const ref = state?.report?.refinement;
  return (
    <>
      {names.length > 0 && (
        <div className="cp-switch wb-sides" role="tablist" aria-label="Side">
          {names.map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={shown === k}
              className={shown === k ? 'on' : ''}
              onClick={() => setSide(k)}
              data-testid={`side-${k}`}
            >
              {k === 'abstract' ? 'Abstract' : 'Concrete'} ({sides[k]!.rows.length})
            </button>
          ))}
        </div>
      )}
      <RelationPanel
        key={shown ?? 'none'}
        state={state}
        gadget={gadget}
        side={shown ?? undefined}
        paintable={shown === 'concrete'}
        freezable
      />
      {ref && (ref.onlyAbstract.length > 0 || ref.onlyConcrete.length > 0) && (
        <section className="wb-section" aria-label="Refinement" data-testid="refinement">
          <h3>
            Refinement <HelpIcon page="guide/compose" />
          </h3>
          <p className="small">
            The abstract relation (from the children’s relations) and the concrete relation (from
            the flattened facts) differ. This usually points to an interaction that the interface
            atoms do not capture.
          </p>
          <div className="wb-diff">
            <RowList
              title="Only in the abstract relation"
              rows={ref.onlyAbstract}
              testid="only-abstract"
            />
            <RowList
              title="Only in the concrete relation"
              rows={ref.onlyConcrete}
              testid="only-concrete"
              paint={gadget}
            />
          </div>
        </section>
      )}
    </>
  );
}

function RowList({
  title,
  rows,
  testid,
  paint,
}: {
  title: string;
  rows: string[][];
  testid: string;
  /** Rows realised by the flattened facts can be painted on this composite. */
  paint?: string;
}) {
  return (
    <div className="wb-diff-col" data-testid={testid}>
      <h4>
        {title} ({rows.length})
      </h4>
      {rows.length === 0 ? (
        <p className="muted small">none</p>
      ) : (
        <ul>
          {rows.map((r, k) => (
            <li key={k}>
              {paint && (
                <button
                  className="wb-cell wb-paint"
                  title="Paint a witness of this state on the flattened view"
                  aria-label="Paint a witness of this state"
                  onClick={() => {
                    openTab(paint);
                    setCompMode('flat');
                    void paintRow(paint, r);
                  }}
                >
                  ◉
                </button>
              )}{' '}
              <code>{r.length ? r.join(' ') : 'empty'}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// implement statements (spec §5)

function ImplementPanel({ state, name }: { state: ObjectState | undefined; name: string }) {
  const r = state?.report;
  const [showProgram, setShowProgram] = useState(false);
  return (
    <>
      <h2 className="wb-results-title">
        {name} <span className="muted small">implement</span>{' '}
        {state && <StatusBadge state={state} />}
      </h2>
      <p className="small">
        The implementation’s relation, with its ports renamed to the stub’s, must equal the stub’s
        exact contract.
      </p>
      {!state?.current && <p className="muted small">{state?.note ?? 'Not run yet.'}</p>}
      {r?.message && <p className="small">{r.message}</p>}
      {r?.contract && (
        <div>
          <p className="muted small">
            {r.contract.realised !== undefined ? `${r.contract.realised} realised` : ''}
            {r.contract.allowed !== undefined ? ` · ${r.contract.allowed} allowed` : ''}
          </p>
          {r.contract.diff && (
            <div className="wb-diff">
              <RowList
                title="Realised but not in the contract"
                rows={r.contract.diff.notAllowed}
                testid="diff-not-allowed"
              />
              <RowList
                title="In the contract but not realised"
                rows={r.contract.diff.notRealisable}
                testid="diff-not-realisable"
              />
            </div>
          )}
        </div>
      )}
      <div className="row">
        <button onClick={() => runChecks([name])} disabled={state?.running || state?.queued}>
          Run
        </button>
        {r?.calls && <ProgramToggle report={r} open={showProgram} setOpen={setShowProgram} />}
      </div>
      {showProgram && r && <ProgramView report={r} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Relation table

function RelationPanel({
  state,
  gadget,
  side,
  paintable = true,
  freezable = true,
}: {
  state: ObjectState | undefined;
  gadget: string;
  /** For composites: which side's relation to show. */
  side?: 'abstract' | 'concrete';
  /** Rows can be painted: a concrete gadget, or the concrete side of a composite. */
  paintable?: boolean;
  freezable?: boolean;
}) {
  const report = state?.report;
  const rel = side ? report?.sides?.[side] : report?.relation;
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<Map<string, string>>(new Map());
  const [io, setIo] = useState(false);
  const [inputs, setInputs] = useState<string[]>([]);
  const [showProgram, setShowProgram] = useState(false);
  const painted = useCanvas((s) => s.painted);

  const header = (
    <h3>
      Relation <HelpIcon page="guide/workbench" />
    </h3>
  );
  if (!state) return <section className="wb-section">{header}</section>;
  const stale = !state.current;
  const running = state.running || state.queued;

  if (!rel) {
    return (
      <section className="wb-section" aria-label="Relation">
        {header}
        <p className="muted small" data-testid="relation-status">
          {running
            ? 'Computing…'
            : state.status === 'stale'
              ? `Not computed for the current text${state.note ? ` (${state.note})` : ''}.`
              : (report?.message ?? state.note ?? `No relation: ${state.status}.`)}
        </p>
        {!running &&
          (state.status === 'stale' || state.status === 'unknown' || state.status === 'error') && (
            <button onClick={() => runChecks([gadget])}>Compute</button>
          )}
        {report?.calls && (
          <ProgramToggle report={report} open={showProgram} setOpen={setShowProgram} />
        )}
      </section>
    );
  }

  const table: RelationTable = rel;
  const view = relationView(table, { hidden, filters });
  const rowKey = (k: number) => tableRowAtoms(table, k).join(' ');
  const paintedRow = painted?.block === gadget && painted.row ? painted.row.join(' ') : undefined;
  const iov = io ? ioView(table, inputs, { hidden, filters }) : undefined;
  const toggleHidden = (id: string) => {
    const h = new Set(hidden);
    if (h.has(id)) h.delete(id);
    else h.add(id);
    setHidden(h);
  };
  const addFilter = (id: string, v: string) => setFilters(new Map(filters).set(id, v));
  const dropFilter = (id: string) => {
    const f = new Map(filters);
    f.delete(id);
    setFilters(f);
  };

  return (
    <section className="wb-section" aria-label="Relation">
      {header}
      {stale && (
        <p className="wb-banner small" data-testid="relation-stale">
          Stale: this is the result for an earlier text.{' '}
          {running ? 'Recomputing…' : state.note ? `${state.note}.` : ''}{' '}
          {!running && <button onClick={() => runChecks([gadget])}>Compute</button>}
        </p>
      )}
      <p className="small">
        <span data-testid="relation-rows">
          {table.cells.length} row{table.cells.length === 1 ? '' : 's'}
        </span>
        {view.rows.length !== table.cells.length && (
          <span className="muted"> · {view.rows.length} shown</span>
        )}
        {report?.timeMs !== undefined && (
          <span className="muted"> · {report.timeMs.toFixed(0)} ms</span>
        )}
        {report?.cached && <span className="muted"> · from the result cache</span>}
      </p>
      <div className="wb-columns" aria-label="Columns">
        {table.columns.map((c) => {
          const id = columnKey(c);
          return (
            <label key={id} className="wb-chip">
              <input type="checkbox" checked={!hidden.has(id)} onChange={() => toggleHidden(id)} />
              {c.kind === 'summary' ? `Σ ${c.key}` : c.key}
            </label>
          );
        })}
        <label className="wb-chip wb-io-toggle">
          <input type="checkbox" checked={io} onChange={(e) => setIo(e.target.checked)} />{' '}
          inputs/outputs
        </label>
      </div>
      {filters.size > 0 && (
        <div className="wb-columns" aria-label="Filters">
          {[...filters].map(([id, v]) => (
            <button
              key={id}
              className="wb-chip filter"
              onClick={() => dropFilter(id)}
              title="Remove filter"
            >
              {id.replace(/^state:/, '').replace(/^summary:/, 'Σ ')} = {v || '—'} ×
            </button>
          ))}
        </div>
      )}
      {io && (
        <div className="wb-columns" aria-label="Inputs">
          <span className="muted small">Inputs:</span>
          {view.columns.map((c) => (
            <label key={c.id} className="wb-chip">
              <input
                type="checkbox"
                checked={inputs.includes(c.id)}
                onChange={(e) =>
                  setInputs(e.target.checked ? [...inputs, c.id] : inputs.filter((x) => x !== c.id))
                }
              />
              {c.key}
            </label>
          ))}
        </div>
      )}
      <div className="wb-table-wrap">
        {iov && iov.inputs.length > 0 ? (
          <table className="wb-table" data-testid="io-table">
            <thead>
              <tr>
                {iov.inputs.map((c) => (
                  <th key={c.id} className="in">
                    {c.key}
                  </th>
                ))}
                {iov.outputs.map((c) => (
                  <th key={c.id}>{c.kind === 'summary' ? `Σ ${c.key}` : c.key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {iov.groups.map((g, k) => (
                <tr key={k}>
                  {g.inputs.map((v, j) => (
                    <td key={j} className="in">
                      {v || '—'}
                    </td>
                  ))}
                  {g.outputs.map((vs, j) => (
                    <td key={j}>{`{${vs.map((v) => v || '—').join(', ')}}`}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="wb-table" data-testid="relation-table">
            <caption className="wb-caption muted small">
              ◉ paints a witness of the row on the canvas; click a value to show only rows with it.
            </caption>
            <thead>
              <tr>
                <th className="wb-paint-head" title="Paint a witness of the row">
                  Paint
                </th>
                {view.columns.map((c) => (
                  <th key={c.id}>{c.kind === 'summary' ? `Σ ${c.key}` : c.key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((r, k) => (
                <tr key={k} className={paintedRow === rowKey(view.sources[k]!) ? 'painted' : ''}>
                  <td>
                    <button
                      className="wb-cell wb-paint"
                      data-testid={`paint-row-${k}`}
                      disabled={stale || !paintable}
                      title={
                        paintable
                          ? 'Paint a witness of this row on the canvas; the arrow keys step through further witnesses'
                          : 'Witnesses exist only for concrete facts: open the concrete side'
                      }
                      aria-label={`Paint a witness of row ${k + 1}`}
                      onClick={() => {
                        openTab(gadget);
                        if (side === 'concrete') setCompMode('flat');
                        void paintRow(gadget, tableRowAtoms(table, view.sources[k]!));
                      }}
                      onKeyDown={(e) => {
                        if (paintedRow !== rowKey(view.sources[k]!)) return;
                        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') stepWitness(1);
                        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') stepWitness(-1);
                        else return;
                        e.preventDefault();
                      }}
                    >
                      ◉
                    </button>
                  </td>
                  {r.map((v, j) => (
                    <td key={j}>
                      <button
                        className="wb-cell"
                        title="Show only rows with this value"
                        onClick={() => addFilter(view.columns[j]!.id, v)}
                      >
                        {v || '—'}
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
              {view.rows.length === 0 && (
                <tr>
                  <td colSpan={view.columns.length + 1} className="muted">
                    {table.cells.length === 0
                      ? 'The relation is empty: the gadget has no solution.'
                      : 'No row matches.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
      <div className="row">
        {freezable && (
          <button
            onClick={() => freeze(gadget, report)}
            disabled={stale || !report?.relation}
            data-testid="freeze"
            title={
              side ? 'Freeze the relation that stands for this composite as a contract' : undefined
            }
          >
            Freeze as contract
          </button>
        )}
        {report?.calls && (
          <ProgramToggle report={report} open={showProgram} setOpen={setShowProgram} />
        )}
      </div>
      {showProgram && report && <ProgramView report={report} />}
    </section>
  );
}

function freeze(gadget: string, report: ObjectReport | undefined) {
  const { project, fileName } = useWb.getState();
  if (!report?.relation) return;
  const f = freezeContract(project, gadget, report.relation);
  if (f.file !== fileName) {
    log(`Cannot freeze ${gadget}: it comes from an included file`, 'error');
    return;
  }
  getEditorBridge()?.insert(f.offset, `\n\n${f.text}`);
  log(`Froze the relation of ${gadget} as contract ${f.name}`);
  openTab(f.name, true);
}

// ---------------------------------------------------------------------------
// Assembled programs (spec §8: read-only view, copy button, clingo command)

export function ProgramToggle({
  report,
  open,
  setOpen,
}: {
  report: ObjectReport;
  open: boolean;
  setOpen: (o: boolean) => void;
}) {
  if (!report.calls?.length) return null;
  return <button onClick={() => setOpen(!open)}>{open ? 'Hide program' : 'Show program'}</button>;
}

export function ProgramView({ report }: { report: ObjectReport }) {
  const files = useMemo(() => exportObject(report, getScheduler().engineVersion), [report]);
  const [k, setK] = useState(0);
  const f = files[Math.min(k, files.length - 1)];
  if (!f) return null;
  return (
    <div className="wb-program" data-testid="program-view">
      {files.length > 1 && (
        <label className="small">
          Solver call{' '}
          <select value={k} onChange={(e) => setK(Number(e.target.value))}>
            {files.map((x, i) => (
              <option key={x.file} value={i}>
                {i + 1}. {x.file}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="small">
        <code>{f.command}</code>
      </p>
      <div className="row">
        <button onClick={() => void navigator.clipboard?.writeText(f.text)}>Copy</button>
        <button onClick={() => files.forEach((x) => download(x.file, x.text))}>
          Export {files.length > 1 ? `${files.length} .lp files` : '.lp'}
        </button>
      </div>
      <CodeView text={f.text} label={`Assembled program ${f.file}`} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Properties and contracts

function Claim({
  state,
  name,
  gadget,
  focused,
}: {
  state: ObjectState | undefined;
  name: string;
  gadget: string;
  focused: boolean;
}) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [showProgram, setShowProgram] = useState(false);
  if (!state) return null;
  const r = state.report;
  const failed =
    state.current &&
    (state.status === 'refuted' || state.status === 'error' || state.status === 'unknown');
  const expanded = open ?? (failed || focused);
  const busy = state.running || state.queued;
  return (
    <li className={`wb-claim${focused ? ' focused' : ''}`} data-testid={`claim-${name}`}>
      <div className="wb-claim-head">
        <button className="wb-link" onClick={() => setOpen(!expanded)} aria-expanded={expanded}>
          {expanded ? '▾' : '▸'} {name}
        </button>
        <span className="muted small">{state.kind}</span>
        <StatusBadge state={state} />
        {state.current && r?.timeMs !== undefined && (
          <span className="muted small">{r.timeMs.toFixed(0)} ms</span>
        )}
        <span className="wb-spacer" />
        <button
          onClick={() => runChecks([name])}
          disabled={
            busy || (state.current && (state.status === 'verified' || state.status === 'refuted'))
          }
          title={
            busy
              ? 'This check is running'
              : state.current && (state.status === 'verified' || state.status === 'refuted')
                ? 'Up to date: the result is for the current text'
                : 'Run this check'
          }
        >
          {busy ? 'Running…' : 'Run'}
        </button>
      </div>
      {expanded && (
        <div className="wb-claim-body">
          {!state.current && (
            <p className="muted small">
              {state.note ? `Stale: ${state.note}.` : 'Stale.'}
              {r ? ' The details below are for an earlier text.' : ''}
            </p>
          )}
          {r?.message && <p className="small">{r.message}</p>}
          {r?.known?.witness && r.known.witness.length > 0 && (
            <p className="small">
              A solution: <code>{r.known.witness.join(' ')}</code>{' '}
              <button
                onClick={() => {
                  openTab(name, true);
                  paintAtoms(name, r.known!.witness!, `a solution of ${name}`);
                }}
                data-testid={`paint-known-${name}`}
              >
                ◉ Paint
              </button>
            </p>
          )}
          {r?.bindings && <Bindings bindings={r.bindings} gadget={gadget} property={name} />}
          {r?.contract && <ContractDetails c={r.contract} gadget={gadget} contract={name} />}
          {r?.calls && r.calls.length > 0 && (
            <ProgramToggle report={r} open={showProgram} setOpen={setShowProgram} />
          )}
          {showProgram && r && <ProgramView report={r} />}
        </div>
      )}
    </li>
  );
}

function Bindings({
  bindings,
  gadget,
  property,
}: {
  bindings: BindingReport[];
  gadget: string;
  property: string;
}) {
  const sweep = bindings.length > 1 || Object.keys(bindings[0]?.params ?? {}).length > 0;
  return (
    <div>
      {bindings.map((b, k) => (
        <div key={k} className="wb-binding" data-testid={b.side ? `binding-${b.side}` : undefined}>
          {sweep && (
            <p className="small">
              {b.side && <strong>{b.side} side</strong>}
              {b.side && Object.keys(b.params).length > 0 && ', '}
              <code>
                {Object.entries(b.params)
                  .map(([p, v]) => `${p} = ${v}`)
                  .join(', ')}
              </code>
              : {statusLabel(b.status)}
              {b.message ? ` (${b.message})` : ''}
            </p>
          )}
          <p className="muted small">
            {b.stats.queries} queries · {b.stats.lookups} table lookups · {b.stats.solverCalls}{' '}
            solver calls
            {b.stats.tableRows !== undefined ? ` · ${b.stats.tableRows} rows` : ''}
          </p>
          {b.counterexample && (
            <CounterexampleView
              cx={b.counterexample}
              gadget={gadget}
              property={property}
              // parameter sweeps and sides: the explanation uses the gadget's own facts
              explainable={!sweep && !b.side}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function CounterexampleView({
  cx,
  gadget,
  property,
  explainable = false,
}: {
  cx: Counterexample;
  gadget?: string;
  property?: string;
  explainable?: boolean;
}) {
  const project = useWb((s) => s.project);
  const g = gadget ? project.byName.get(gadget) : undefined;
  const concrete = explainable && g?.kind === 'gadget' && g.variant === 'concrete';
  return (
    <div className="wb-cx" data-testid="counterexample">
      <p className="small">
        <strong>Counterexample</strong>
        {cx.binding.length > 0 && (
          <>
            {' '}
            at <code>{cx.binding.map((b) => `${b.variable} = ${b.value}`).join(', ')}</code>
          </>
        )}
      </p>
      <table className="wb-table">
        <thead>
          <tr>
            <th>Query</th>
            <th>Value</th>
            <th>Via</th>
            <th>Witness</th>
          </tr>
        </thead>
        <tbody>
          {cx.queries.map((q, k) => (
            <tr key={k}>
              <td>
                <code>{q.query}</code>
              </td>
              <td className={q.value ? 'v-true' : 'v-false'}>{q.value ? 'true' : 'false'}</td>
              <td className="muted">{q.via}</td>
              <td>
                {q.witness && gadget && (
                  <button
                    className="wb-paint-button"
                    data-testid={`paint-cx-${k}`}
                    title="Paint this witness on the canvas"
                    onClick={() => {
                      openTab(gadget);
                      // on a composite, witnesses live in the flattened view
                      setCompMode('flat');
                      // a table lookup gives an interface state: fetch its witnesses
                      if (q.witness!.every((a) => /^(state|summary)\(/.test(a)))
                        void paintRow(gadget, q.witness!);
                      else paintAtoms(gadget, q.witness!, q.query);
                    }}
                  >
                    ◉ Paint
                  </button>
                )}{' '}
                <code className="small">{q.witness?.join(' ') ?? ''}</code>
                {concrete && !q.value && /^sat\(/.test(q.query) && (
                  <Why gadget={gadget!} assuming={property!} query={q.query} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Why a row is not realisable (M20): core's `explainRow` finds a minimal set
 * of the gadget's facts that rules it out; it is shown and selected on the
 * canvas.
 */
function Why({
  gadget,
  assuming,
  row,
  query,
}: {
  gadget: string;
  /** The contract or property whose `assuming` restricts the solutions. */
  assuming: string;
  row?: string[];
  query?: string;
}) {
  const [state, setState] = useState<'idle' | 'busy' | Explanation>('idle');
  const run = async () => {
    const { project, limits } = useWb.getState();
    const g = project.byName.get(gadget);
    const c = project.byName.get(assuming);
    if (g?.kind !== 'gadget') return;
    setState('busy');
    const opts = {
      ...(c?.kind === 'contract' || c?.kind === 'property' ? { assuming: c } : {}),
      timeoutMs: limits.explicitTimeoutMs,
    };
    try {
      const r = query
        ? await explainQuery(project, g, query, engineFor('interactive'), opts)
        : await explainRow(project, g, row ?? [], engineFor('interactive'), opts);
      setState(r);
      if (r.status === 'explained' && r.facts.length) show(r);
    } catch (e) {
      log(`Cannot explain the row: ${(e as Error).message}`, 'error');
      setState('idle');
    }
  };
  const show = (r: Explanation) => {
    openTab(gadget, true);
    selectIn(gadget, r.elements, r.facts);
  };
  if (state === 'idle')
    return (
      <>
        {' '}
        <button
          className="link small"
          onClick={() => void run()}
          title={
            query
              ? 'Find the facts that make this query false'
              : 'Find the facts that rule this state out'
          }
          data-testid="why-row"
        >
          why?
        </button>
      </>
    );
  if (state === 'busy') return <span className="muted small"> looking…</span>;
  return (
    <div className="wb-why small" data-testid="why-result">
      <span className={state.status === 'explained' ? '' : 'v-warn'}>{state.message}</span>
      {state.facts.length > 0 && (
        <>
          : <code>{state.facts.map((f) => `${f}.`).join(' ')}</code>{' '}
          <button className="link" onClick={() => show(state)} data-testid="why-show">
            select on the canvas
          </button>
        </>
      )}
    </div>
  );
}

function ContractDetails({
  c,
  gadget,
  contract,
}: {
  c: NonNullable<ObjectReport['contract']>;
  gadget: string;
  contract: string;
}) {
  return (
    <div>
      <p className="muted small">
        mode {c.mode}
        {c.realised !== undefined ? ` · ${c.realised} realisable` : ''}
        {c.allowed !== undefined ? ` · ${c.allowed} allowed` : ''}
      </p>
      {c.diff && <DiffView diff={c.diff} gadget={gadget} contract={contract} />}
    </div>
  );
}

/** Spec §8, "Contract diff": the two kinds of differing rows, side by side. */
function DiffView({
  diff,
  gadget,
  contract,
}: {
  diff: ContractDiff;
  gadget: string;
  contract: string;
}) {
  const project = useWb((s) => s.project);
  const g = project.byName.get(gadget);
  const explainable = g?.kind === 'gadget' && g.variant === 'concrete';
  if (diff.notAllowed.length === 0 && diff.notRealisable.length === 0) return null;
  const col = (title: string, rows: string[][], testid: string, paint: boolean) => (
    <div className="wb-diff-col" data-testid={testid}>
      <h4>
        {title} ({rows.length})
      </h4>
      {rows.length === 0 ? (
        <p className="muted small">none</p>
      ) : (
        <ul>
          {rows.map((r, k) => (
            <li key={k}>
              {paint && (
                <button
                  className="wb-cell wb-paint"
                  title="Paint a witness of this state on the canvas"
                  aria-label="Paint a witness of this state"
                  onClick={() => {
                    openTab(gadget);
                    void paintRow(gadget, r);
                  }}
                >
                  ◉
                </button>
              )}{' '}
              <code>{r.length ? r.join(' ') : 'empty'}</code>
              {!paint && explainable && <Why gadget={gadget} assuming={contract} row={r} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <div className="wb-diff">
      {col('Realisable but not allowed', diff.notAllowed, 'diff-not-allowed', true)}
      {col('Allowed but not realisable', diff.notRealisable, 'diff-not-realisable', false)}
    </div>
  );
}
