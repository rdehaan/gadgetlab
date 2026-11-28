// Results of a bounded test and of a reduction (spec §6, "Results"): the
// summary, the table of instances (failures first; it can be filtered and
// sorted), the plot of target
// size against source size, and the row actions that open an instance in the
// reduction viewer or save it as an `instance` block. A passing test reads
// "Tested (n instances)", never a bare tick (spec §13).
import { useMemo, useState } from 'react';
import {
  DEFAULT_ROW_SORT,
  failureLabel,
  getBlock,
  statusText,
  viewRows,
  type InstanceRow,
  type RowFilter,
  type RowSort,
  type RowSortKey,
  type ObjectState,
  type Reduction,
  type Test,
  type TestFailure,
  type TestSummary,
  type TestCoverage,
} from '@gadgetlab/core';
import { saveAsInstance, showInViewer } from './canvas/viewer';
import { HelpIcon, ProgramToggle, ProgramView } from './Results';
import { FamilyPreview } from './Families';
import { ShrinkPanel, shrinkRow } from './Shrink';
import { StatusBadge } from './StatusBadge';
import { cancelJob, getEditorBridge, openTab, runChecks, useWb } from './store';

const RANK: Record<InstanceRow['outcome'], number> = { fail: 0, error: 1, unknown: 2, pass: 3 };
const OUTCOME: Record<InstanceRow['outcome'], string> = {
  pass: 'pass',
  fail: 'FAIL',
  error: 'error',
  unknown: 'timed out',
};
const PAGE = 100;

const answer = (a: string | undefined) => (a === undefined ? '–' : a === 'unknown' ? '?' : a);

export function TestPanel({ test, state }: { test: Test; state: ObjectState | undefined }) {
  const project = useWb((s) => s.project);
  const jobs = useWb((s) => s.snap.jobs);
  const [showProgram, setShowProgram] = useState(false);
  const red = getBlock(project, test.reduction.name, 'reduction');
  // a test on a problem (M14) compares its encoding with its reference
  const onProblem = getBlock(project, test.reduction.name, 'problem');
  const report = state?.report;
  const running = state?.running || state?.queued;
  const job = jobs.find((j) => j.name === test.name);
  const progress = state?.progress;
  // while a run is in flight its rows stream in; otherwise the last report's rows
  const rows = progress ? progress.rows : (report?.test?.rows ?? []);
  const summary = !progress ? report?.test?.summary : undefined;
  const decided = report?.test?.summary.decided;

  return (
    <>
      <h2 className="wb-results-title">
        {test.name} <span className="muted small">test on {test.reduction.name}</span>{' '}
        {state && (
          <StatusBadge
            state={state}
            {...(state.current && decided !== undefined
              ? { text: statusText(state.status, decided) }
              : {})}
          />
        )}
        <HelpIcon page={onProblem ? 'guide/trust' : 'guide/reductions'} />
      </h2>
      <div className="row">
        <button
          onClick={() => runChecks([test.name])}
          disabled={running || state?.status === 'blocked'}
          data-testid="run-test"
          title="Run the test on its instances"
        >
          {running ? 'Running…' : state?.current && report?.test ? 'Run again' : 'Run test'}
        </button>
        {job && (
          <button onClick={() => cancelJob(job.id)} data-testid="cancel-test">
            Cancel
          </button>
        )}
        {report?.calls && report.calls.length > 0 && (
          <ProgramToggle report={report} open={showProgram} setOpen={setShowProgram} />
        )}
      </div>
      {!running && <FamilyPreview test={test} />}
      {progress && (
        <p className="small" data-testid="test-progress" aria-live="polite">
          <progress value={progress.done} max={Math.max(1, progress.total)} /> {progress.done} of{' '}
          {progress.total} instances, {progress.failures} failing
        </p>
      )}
      {state && !state.current && !running && (
        <p className="wb-banner small" data-testid="test-stale">
          {report?.test
            ? 'Stale: the project changed since this run. The results below are for an earlier text.'
            : state.status === 'blocked'
              ? (state.note ?? 'Blocked by errors.')
              : 'Not run yet. Tests do not run automatically: press Run test.'}
        </p>
      )}
      {state?.current && report?.message && (
        <p className="small" data-testid="test-message">
          {report.message}
        </p>
      )}
      {showProgram && report && <ProgramView report={report} />}
      {summary && summary.instances > 0 && (
        <Summary
          s={summary}
          problem={Boolean(onProblem)}
          overBudget={rows.filter((r) => r.overBudget).length}
          counted={
            rows.filter(
              (r) =>
                r.source === 'yes' &&
                r.counts?.source !== undefined &&
                r.counts.target !== undefined,
            ).length
          }
        />
      )}
      {summary && report?.test?.coverage && <Coverage coverage={report.test.coverage} />}
      {!progress && rows.length > 0 && (red || onProblem) && (
        <ShrinkPanel
          test={test}
          {...(red ? { reduction: red.name } : {})}
          source={red ? red.source.name : onProblem!.name}
          rows={rows}
        />
      )}
      {rows.length > 0 && red && (
        <>
          <SizePlot rows={rows} />
          <InstanceTable rows={rows} test={test} red={red} source={red.source.name} />
        </>
      )}
      {rows.length > 0 && onProblem && (
        <InstanceTable rows={rows} test={test} source={onProblem.name} />
      )}
    </>
  );
}

function Summary({
  s,
  problem,
  overBudget,
  counted,
}: {
  s: TestSummary;
  /** A test on a problem: source and target are the encoding and the reference. */
  problem: boolean;
  overBudget: number;
  /** Yes-instances whose solutions were counted on both sides (`expect parsimonious`). */
  counted: number;
}) {
  const maps = Object.entries(s.maps);
  return (
    <section className="wb-section" aria-label="Summary" data-testid="test-summary">
      <h3>Summary</h3>
      <table className="wb-table tr-summary">
        <tbody>
          <tr>
            <th>Instances</th>
            <td>
              {s.instances}
              {s.complete ? ' (all the generator has)' : ''}, {s.decided} decided
            </td>
          </tr>
          <tr>
            <th>{problem ? 'Encoding' : 'Source'}</th>
            <td>
              {s.source.yes} yes, {s.source.no} no
            </td>
          </tr>
          <tr>
            <th>{problem ? 'Reference' : 'Target'}</th>
            <td>
              {s.target.yes} yes, {s.target.no} no
              {s.levels.length ? ` (${s.levels.join(' and ')})` : ''}
            </td>
          </tr>
          <tr>
            <th>Failures</th>
            <td className={s.failures ? 'v-false' : ''}>
              {s.failures}
              {Object.entries(s.kinds).map(([k, n]) => (
                <span key={k}>
                  {' '}
                  · {n} × {failureLabel(k as TestFailure['kind'])}
                </span>
              ))}
            </td>
          </tr>
          <tr>
            <th>{overBudget ? 'Undecided' : 'Timeouts'}</th>
            <td>
              {overBudget
                ? `${s.timeouts - overBudget} timed out, ${overBudget} over the limit on solver calls`
                : s.timeouts}
              {s.errors ? `, ${s.errors} errors` : ''}
            </td>
          </tr>
          {s.renamed && (
            <tr data-testid="summary-renamed">
              <th title="up to renaming: one instance per class of renamings of its elements">
                Up to renaming
              </th>
              <td>
                {s.renamed.dropped} renamed instances left out
                {s.renamed.exact ? '' : ' (approximately, for very symmetric instances)'}
              </td>
            </tr>
          )}
          {s.balance && (
            <tr data-testid="summary-balance">
              <th title="balance: as many yes- as no-instances">Balanced</th>
              <td>
                {s.balance.yes} yes and {s.balance.no} no kept, {s.balance.dropped} dropped
              </td>
            </tr>
          )}
          {maps.map(([name, m]) => (
            <tr key={name}>
              <th>{name}</th>
              <td className={m.failed ? 'v-false' : ''}>
                {m.checked - m.failed} of {m.checked} witnesses pass
              </td>
            </tr>
          ))}
          {counted > 0 && (
            <tr data-testid="summary-counts">
              <th title="expect parsimonious: the numbers of solutions of source and image">
                Solutions counted
              </th>
              <td className={s.kinds['count-mismatch'] ? 'v-false' : ''}>
                {counted} yes-instances, {counted - (s.kinds['count-mismatch'] ?? 0)} with equal
                numbers
              </td>
            </tr>
          )}
          {(s.claims ?? []).map((c) => (
            <tr key={c.text} data-testid="summary-claim">
              <th title="A claim of the reduction about its image, checked on every instance">
                <code>{c.text}</code>
              </th>
              <td className={c.failed ? 'v-false' : ''}>
                {c.checked - c.failed} of {c.checked} instances within the bound
              </td>
            </tr>
          ))}
          {s.growth && (
            <tr data-testid="summary-growth">
              <th title="The exponent e of the image's size (elements) ~ n^e, fitted per value of the source parameter: evidence, not a proof">
                Growth in n
              </th>
              <td>{s.growth.byK.map((g) => `k = ${g.k}: n^${g.exponent}`).join(', ')}</td>
            </tr>
          )}
          {(s.warnings ?? []).map((w) => (
            <tr key={w} data-testid="summary-warning">
              <th title="A sanity check of the encoding found something; a warning, not a failure">
                Warning
              </th>
              <td className="v-warn">{w}</td>
            </tr>
          ))}
          {(s.depends ?? []).map((d) => (
            <tr key={d.text} data-testid="summary-depends">
              <th title="Instances that agree on the source predicates must have images that agree on the target predicates">
                <code>{d.text}</code>
              </th>
              <td className={d.failed ? 'v-false' : d.compared ? '' : 'muted'}>
                {d.compared
                  ? `${d.compared} of ${d.groups} groups compared, ${d.failed} instances differ`
                  : 'not exercised: no two instances agree on its source predicates'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Coverage (M20): which rules of the reduction fired on the family, and which
// rows of each placed gadget's relation some image used. A rule or row the
// family never exercised is untested: a passing test says nothing about it.

function Coverage({ coverage }: { coverage: TestCoverage }) {
  const [open, setOpen] = useState(false);
  const blocks = coverage.rules.filter((b) => b.rules.length > 0);
  const idle = blocks.reduce(
    (n, b) => n + (b.runs ? b.rules.filter((r) => r.fired === 0).length : 0),
    0,
  );
  const rows = coverage.rows ?? [];
  const unused = rows.reduce((n, r) => n + r.rows - r.used, 0);
  const total = rows.reduce((n, r) => n + r.rows, 0);
  const gaps = idle + unused;
  return (
    <section className="wb-section" aria-label="Coverage" data-testid="test-coverage">
      <h3>
        Coverage{' '}
        <span className={`small ${gaps ? 'v-warn' : 'muted'}`} data-testid="coverage-summary">
          {gaps
            ? [
                idle ? `${idle} rule${idle === 1 ? '' : 's'} never fired` : '',
                unused ? `${unused} of ${total} relation rows never used` : '',
              ]
                .filter(Boolean)
                .join(', ')
            : coverage.rows
              ? 'every rule fired and every relation row was used'
              : 'every rule fired (relation rows: abstract level only)'}
        </span>
        <button className="link small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'hide' : 'details'}
        </button>
      </h3>
      {open && (
        <>
          <p className="small muted">
            A rule that never fired, or a relation row that no image used, was not exercised by this
            family: the test is no evidence about it. Widen the family to reach it.
          </p>
          {blocks.map((b) => (
            <div
              key={b.block}
              className="small"
              data-testid={`coverage-${b.block.replace(' ', '-')}`}
            >
              <strong>{b.block}</strong>{' '}
              <span className="muted">
                {b.runs === 0
                  ? 'did not run'
                  : `${b.rules.filter((r) => r.fired > 0).length} of ${b.rules.length} rules fired, over ${b.runs} run${b.runs === 1 ? '' : 's'}`}
              </span>
              <ul className="tr-coverage">
                {b.rules
                  .filter((r) => b.runs > 0 && r.fired === 0)
                  .map((r) => (
                    <li key={r.k}>
                      <button
                        className="link"
                        onClick={() => revealLine(r.line)}
                        title="Show the rule in the text"
                      >
                        line {r.line}
                      </button>{' '}
                      <code>{r.text}</code> <span className="v-warn">never fired</span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          {coverage.rowsNote && <p className="small muted">{coverage.rowsNote}</p>}
          {rows.map((r) => (
            <div
              key={`${r.gadget}${JSON.stringify(r.params ?? {})}`}
              className="small"
              data-testid={`coverage-rows-${r.gadget}`}
            >
              <strong>{r.gadget}</strong>
              {r.params
                ? ` (${Object.entries(r.params)
                    .map(([k, v]) => `${k} = ${v}`)
                    .join(', ')})`
                : ''}{' '}
              <span className={r.used < r.rows ? 'v-warn' : 'muted'}>
                {r.used} of {r.rows} relation rows used
              </span>
              {r.unused.length > 0 && (
                <ul className="tr-coverage">
                  {r.unused.slice(0, 20).map((row) => (
                    <li key={row.join(' ')}>
                      <code>{row.join(' ') || 'empty'}</code>
                    </li>
                  ))}
                  {r.unused.length > 20 && (
                    <li className="muted">and {r.unused.length - 20} more</li>
                  )}
                </ul>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** Moves the editor to a line of the project file. */
function revealLine(line: number) {
  const { project } = useWb.getState();
  const file = project.files[0];
  if (!file) return;
  let offset = 0;
  for (let l = 1; l < line; l++) offset = file.text.indexOf('\n', offset) + 1;
  getEditorBridge()?.reveal(offset);
}

// ---------------------------------------------------------------------------
// Target size against source size (spec §6): one mark per distinct pair of
// sizes, its area growing with the number of instances there. The outcome is
// carried by shape and label as well as colour.

type Measure = 'elements' | 'facts';

interface Dot {
  x: number;
  y: number;
  n: number;
  outcome: InstanceRow['outcome'];
}

function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const step = Math.max(1, Math.ceil(max / 4));
  const out: number[] = [];
  for (let v = 0; v <= max + step - 1; v += step) out.push(v);
  return out;
}

function SizePlot({ rows }: { rows: InstanceRow[] }) {
  const [measure, setMeasure] = useState<Measure>('elements');
  const dots = useMemo(() => {
    const by = new Map<string, Dot>();
    for (const r of rows) {
      if (!r.targetSize) continue;
      const x = r.sourceSize[measure];
      const y = r.targetSize[measure];
      // a failing instance at a point decides the point's mark
      const key = `${x},${y}`;
      const d = by.get(key);
      if (!d) by.set(key, { x, y, n: 1, outcome: r.outcome });
      else {
        d.n++;
        if (RANK[r.outcome] < RANK[d.outcome]) d.outcome = r.outcome;
      }
    }
    return [...by.values()].sort((a, b) => RANK[b.outcome] - RANK[a.outcome]);
  }, [rows, measure]);
  if (dots.length === 0) return null;
  const W = 320;
  const H = 200;
  const m = { l: 44, r: 12, t: 10, b: 34 };
  const xt = ticks(Math.max(...dots.map((d) => d.x)));
  const yt = ticks(Math.max(...dots.map((d) => d.y)));
  const xMax = xt[xt.length - 1]!;
  const yMax = yt[yt.length - 1]!;
  const sx = (v: number) => m.l + (v / xMax) * (W - m.l - m.r);
  const sy = (v: number) => H - m.b - (v / yMax) * (H - m.t - m.b);
  const present = [...new Set(dots.map((d) => d.outcome))];
  return (
    <section className="wb-section" aria-label="Target size against source size">
      <h3>
        Size of the target{' '}
        <span className="cp-switch" role="tablist" aria-label="Measure">
          {(['elements', 'facts'] as const).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={measure === k}
              className={measure === k ? 'on' : ''}
              onClick={() => setMeasure(k)}
            >
              {k}
            </button>
          ))}
        </span>
      </h3>
      <svg
        className="tr-plot"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Target ${measure} against source ${measure}, ${dots.length} distinct sizes`}
        data-testid="size-plot"
      >
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line className="tr-grid" x1={m.l} x2={W - m.r} y1={sy(v)} y2={sy(v)} />
            <text className="tr-tick" x={m.l - 6} y={sy(v) + 3} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} className="tr-tick" x={sx(v)} y={H - m.b + 14} textAnchor="middle">
            {v}
          </text>
        ))}
        <line className="tr-axis" x1={m.l} x2={W - m.r} y1={H - m.b} y2={H - m.b} />
        <text className="tr-label" x={(m.l + W - m.r) / 2} y={H - 4} textAnchor="middle">
          source {measure}
        </text>
        <text
          className="tr-label"
          transform={`translate(11 ${(m.t + H - m.b) / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          target {measure}
        </text>
        {dots.map((d) => {
          const r = Math.min(11, 4 + Math.sqrt(d.n));
          const cx = sx(d.x);
          const cy = sy(d.y);
          return (
            <g key={`${d.x},${d.y}`} className={`tr-dot o-${d.outcome}`} data-testid="size-dot">
              <title>
                {`${d.n} instance${d.n === 1 ? '' : 's'}: source ${d.x} ${measure}, target ${d.y} ${measure} (${OUTCOME[d.outcome]})`}
              </title>
              {/* a larger, invisible hit target */}
              <circle cx={cx} cy={cy} r={r + 6} fill="transparent" />
              <Mark outcome={d.outcome} cx={cx} cy={cy} r={r} />
            </g>
          );
        })}
      </svg>
      <p className="tr-legend small">
        {present.map((o) => (
          <span key={o} className={`tr-dot o-${o}`}>
            <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">
              <Mark outcome={o} cx={0} cy={0} r={5} />
            </svg>{' '}
            <span className="tr-legend-text">{OUTCOME[o]}</span>
          </span>
        ))}
        <span className="muted">larger marks hold more instances</span>
      </p>
    </section>
  );
}

/** Circle for a pass, diamond for a failure or error, square for a timeout. */
function Mark({
  outcome,
  cx,
  cy,
  r,
}: {
  outcome: InstanceRow['outcome'];
  cx: number;
  cy: number;
  r: number;
}) {
  if (outcome === 'pass') return <circle cx={cx} cy={cy} r={r} />;
  if (outcome === 'unknown')
    return <rect x={cx - r * 0.85} y={cy - r * 0.85} width={r * 1.7} height={r * 1.7} />;
  return (
    <path
      d={`M${cx} ${cy - r * 1.2}L${cx + r * 1.2} ${cy}L${cx} ${cy + r * 1.2}L${cx - r * 1.2} ${cy}Z`}
    />
  );
}

// ---------------------------------------------------------------------------

const PROBLEM_COLUMNS: { key?: RowSortKey; label: string; title: string }[] = [
  { key: 'index', label: '#', title: 'Position in the family' },
  { key: 'outcome', label: 'Result', title: 'Failures first' },
  { key: 'source', label: 'Encoding', title: "The encoding's answer" },
  { label: 'Reference', title: "The reference's answer" },
  { key: 'time', label: 'ms', title: 'Time for this instance' },
];

const COLUMNS: { key?: RowSortKey; label: string; title: string }[] = [
  { key: 'index', label: '#', title: 'Position in the family' },
  { key: 'outcome', label: 'Result', title: 'Failures first' },
  { key: 'source', label: 'Source', title: 'Is the source a yes-instance?' },
  { label: 'Target', title: "The target's answer: concrete / abstract" },
  { key: 'targetSize', label: 'Size', title: 'Target size: elements, facts' },
  { key: 'time', label: 'ms', title: 'Time for this instance' },
];

function InstanceTable({
  rows,
  test,
  red,
  source,
}: {
  rows: InstanceRow[];
  test: Test;
  /** Absent for a test on a problem: its rows have no image to view. */
  red?: Reduction;
  /** The problem of the instances. */
  source: string;
}) {
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);
  const [filter, setFilter] = useState<RowFilter>({});
  const [sort, setSort] = useState<RowSort>(DEFAULT_ROW_SORT);
  // filtering and ordering are core's (`viewRows`); the table only pages
  const sorted = useMemo(() => viewRows(rows, filter, sort), [rows, filter, sort]);
  const title = (r: InstanceRow) => r.name ?? `instance ${r.index + 1} of ${test.name}`;
  const view = red
    ? (r: InstanceRow, failure?: TestFailure) =>
        showInViewer(test.name, red.name, r.facts, title(r), failure)
    : undefined;
  const save = (r: InstanceRow) =>
    saveAsInstance(
      test.name,
      source,
      r.facts,
      r.outcome === 'fail' ? `${test.name}_counterexample` : `${test.name}_instance`,
      r.outcome === 'fail'
        ? `counterexample of test ${test.name}: ${r.failures.map((f) => failureLabel(f.kind)).join(', ')}`
        : `instance ${r.index + 1} of test ${test.name}`,
    );
  const bad = rows.filter((r) => r.outcome !== 'pass').length;
  const only = filter.outcome === 'not-pass';
  const filtered = sorted.length !== rows.length;
  const sortBy = (key: RowSortKey) =>
    setSort(sort.key === key ? { key, descending: !sort.descending } : { key });
  return (
    <section className="wb-section" aria-label="Instances">
      <h3>
        Instances{' '}
        <label className="wb-chip">
          <input
            type="checkbox"
            checked={only}
            onChange={(e) =>
              setFilter({ ...filter, outcome: e.target.checked ? 'not-pass' : 'all' })
            }
          />{' '}
          only the {bad} that did not pass
        </label>
      </h3>
      <div className="tr-filters small" role="group" aria-label="Filter the instances">
        <label>
          Result{' '}
          <select
            value={filter.outcome ?? 'all'}
            onChange={(e) =>
              setFilter({ ...filter, outcome: e.target.value as RowFilter['outcome'] })
            }
            data-testid="filter-outcome"
          >
            <option value="all">all</option>
            <option value="not-pass">did not pass</option>
            <option value="fail">failed</option>
            <option value="unknown">not decided</option>
            <option value="error">error</option>
            <option value="pass">passed</option>
          </select>
        </label>
        <label>
          Source{' '}
          <select
            value={filter.source ?? 'all'}
            onChange={(e) =>
              setFilter({ ...filter, source: e.target.value as RowFilter['source'] })
            }
            data-testid="filter-source"
          >
            <option value="all">all</option>
            <option value="yes">yes-instances</option>
            <option value="no">no-instances</option>
            <option value="unknown">not decided</option>
          </select>
        </label>
        <label>
          Containing{' '}
          <input
            type="search"
            value={filter.text ?? ''}
            placeholder="a fact, such as lit(c(1)"
            onChange={(e) => setFilter({ ...filter, text: e.target.value })}
            data-testid="filter-text"
          />
        </label>
        <span className="muted" data-testid="filter-count" aria-live="polite">
          {filtered ? `${sorted.length} of ${rows.length} instances` : `${rows.length} instances`}
        </span>
        {(filtered || sort.key !== DEFAULT_ROW_SORT.key || sort.descending) && (
          <button
            className="link"
            onClick={() => (setFilter({}), setSort(DEFAULT_ROW_SORT))}
            data-testid="filter-clear"
          >
            Clear
          </button>
        )}
      </div>
      <div className="wb-table-wrap">
        <table className="wb-table" data-testid="instance-table">
          <thead>
            <tr>
              {(red ? COLUMNS : PROBLEM_COLUMNS).map((c) => {
                const key = c.key;
                const on = key !== undefined && sort.key === key;
                return (
                  <th
                    key={c.label}
                    title={c.title}
                    aria-sort={on ? (sort.descending ? 'descending' : 'ascending') : undefined}
                  >
                    {key ? (
                      <button
                        className="tr-sort"
                        onClick={() => sortBy(key)}
                        data-testid={`sort-${key}`}
                        title={`${c.title}. Click to sort.`}
                      >
                        {c.label}
                        {on ? (sort.descending ? ' ▼' : ' ▲') : ''}
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((r) => (
              <Row
                key={r.index}
                r={r}
                open={open === r.index}
                toggle={() => setOpen(open === r.index ? null : r.index)}
                view={view}
                save={save}
                shrink={() => shrinkRow(test, r)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length === 0 && (
        <p className="muted small" data-testid="filter-empty">
          No instance matches the filter.
        </p>
      )}
      {sorted.length > limit && (
        <p className="small">
          Showing {limit} of {sorted.length}.{' '}
          <button className="link" onClick={() => setLimit(limit + 5 * PAGE)}>
            Show more
          </button>
        </p>
      )}
    </section>
  );
}

function Row({
  r,
  open,
  toggle,
  view,
  save,
  shrink,
}: {
  r: InstanceRow;
  open: boolean;
  toggle: () => void;
  view: ((r: InstanceRow, f?: TestFailure) => void) | undefined;
  save: (r: InstanceRow) => void;
  shrink: () => void;
}) {
  const target = [r.concrete, r.abstract, r.reference].filter((x) => x !== undefined).map(answer);
  return (
    <>
      <tr
        className={`tr-row o-${r.outcome}`}
        data-testid={`instance-row-${r.index}`}
        data-outcome={r.outcome}
      >
        <td>
          <button
            className="wb-cell"
            onClick={toggle}
            aria-expanded={open}
            title="Show the instance"
          >
            {open ? '▾' : '▸'} {r.name ?? r.index + 1}
          </button>
        </td>
        <td className={r.outcome === 'pass' ? 'v-true' : r.outcome === 'unknown' ? '' : 'v-false'}>
          {r.overBudget ? 'over the call limit' : OUTCOME[r.outcome]}
          {r.failures[0] && r.outcome === 'fail' ? `: ${failureLabel(r.failures[0].kind)}` : ''}
        </td>
        <td title={r.counts?.source !== undefined ? 'with its number of solutions' : undefined}>
          {answer(r.source)}
          {r.counts?.source !== undefined ? ` (${r.counts.source})` : ''}
        </td>
        <td title={r.counts?.target !== undefined ? 'with its number of solutions' : undefined}>
          {target.join(' / ') || '–'}
          {r.counts?.target !== undefined ? ` (${r.counts.target})` : ''}
        </td>
        {view && <td>{r.targetSize ? `${r.targetSize.elements}, ${r.targetSize.facts}` : '–'}</td>}
        <td>{r.timeMs.toFixed(0)}</td>
        <td className="tr-actions">
          {view && (
            <>
              <button
                className="link"
                onClick={() =>
                  view(
                    r,
                    r.failures.find((f) => f.input && f.kind !== 'dependency'),
                  )
                }
                data-testid={`view-row-${r.index}`}
                title="Open the source instance and its image in the reduction viewer"
              >
                View
              </button>{' '}
            </>
          )}
          <button
            className="link"
            onClick={() => save(r)}
            data-testid={`save-row-${r.index}`}
            title="Save the source instance as an instance block"
          >
            Save
          </button>
          {r.outcome === 'fail' && !r.failures.every((f) => f.kind === 'dependency') && (
            <>
              {' '}
              <button
                className="link"
                onClick={shrink}
                data-testid={`shrink-row-${r.index}`}
                title="Look for a smaller instance that fails the same way"
              >
                Shrink
              </button>
            </>
          )}
        </td>
      </tr>
      {open && (
        <tr className="tr-detail">
          <td colSpan={7}>
            <p className="small">
              <code>{r.facts.map((f) => `${f}.`).join(' ')}</code>
            </p>
            {r.note && <p className="small muted">{r.note}</p>}
            {r.failures.map((f, k) => (
              <div key={k} className="tr-failure small" data-testid="row-failure">
                <strong>
                  {failureLabel(f.kind)}
                  {f.level ? ` (${f.level})` : ''}
                </strong>
                : {f.message}
                {f.input && f.kind !== 'dependency' && (
                  <p>
                    witness: <code>{f.input.join(' ') || '(empty)'}</code>
                  </p>
                )}
                {f.derived && f.kind !== 'dependency' && (
                  <p>
                    derived: <code>{f.derived.join(' ') || '(nothing)'}</code>
                  </p>
                )}
                {view && f.input && f.kind !== 'dependency' && (
                  <button onClick={() => view(r, f)} data-testid="paint-failure">
                    ◉ Paint in the viewer
                  </button>
                )}
              </div>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

/** A reduction's panel: its status and its tests. Its viewer expands it on a chosen instance. */
export function ReductionPanel({ red, state }: { red: Reduction; state: ObjectState | undefined }) {
  const project = useWb((s) => s.project);
  const objects = useWb((s) => s.snap.objects);
  const tests = project.blocks.filter((b) => b.kind === 'test' && b.reduction.name === red.name);
  const maps = red.subs.map((s) => s.name).filter((n) => / /.test(n));
  return (
    <>
      <h2 className="wb-results-title">
        {red.name}{' '}
        <span className="muted small">
          reduction {red.source.name} → {red.target.name}
        </span>{' '}
        {state && <StatusBadge state={state} />} <HelpIcon page="guide/reductions" />
      </h2>
      {state?.note && <p className="small">{state.note}</p>}
      <p className="small muted">
        A reduction is checked by its tests. Choose a source instance above the canvas to expand it
        and see its image.
        {maps.length ? ` Witness maps: ${maps.join(', ')}.` : ' It has no witness maps.'}
        {red.subs.some((s) => s.name === 'accept') ? ' It has an accept block.' : ''}
      </p>
      {red.depends.length > 0 && (
        <p className="small muted" data-testid="reduction-depends">
          Its tests check {red.depends.length === 1 ? 'the statement' : 'the statements'}{' '}
          {red.depends.map((d, k) => (
            <span key={k}>
              {k ? ', ' : ''}
              <code>{d.text}</code>
            </span>
          ))}
          .
        </p>
      )}
      <section className="wb-section" aria-label="Tests">
        <h3>Tests</h3>
        {tests.length === 0 && (
          <p className="muted small">
            None yet. Write a <code>test … on {red.name}</code> block.
          </p>
        )}
        <ul className="wb-claims">
          {tests.map((t) => {
            const st = objects.find((o) => o.name === t.name);
            const n = st?.report?.test?.summary.decided;
            return (
              <li key={t.name} className="wb-claim">
                <div className="wb-claim-head">
                  <button className="wb-link" onClick={() => openTab(t.name, true)}>
                    {t.name}
                  </button>
                  {st && (
                    <StatusBadge
                      state={st}
                      {...(st.current && n !== undefined ? { text: statusText(st.status, n) } : {})}
                    />
                  )}
                  <span className="wb-spacer" />
                  <button onClick={() => runChecks([t.name])} disabled={st?.running || st?.queued}>
                    {st?.running || st?.queued ? 'Running…' : 'Run'}
                  </button>
                </div>
                {st?.current && st.report?.message && (
                  <div className="wb-claim-body">
                    <p className="small">{st.report.message}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
