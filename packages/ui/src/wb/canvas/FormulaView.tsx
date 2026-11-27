// The formula view (M15): a renderer for problems whose view has a `formula`
// line. Clauses are rows of literal chips; variables are grouped by their
// predicate (one group per quantifier block); a painted witness colours each
// literal and marks the clauses it satisfies. Edits are core's formula edit
// operations, applied like every canvas edit (one undoable text change), so
// facts written by rules stay locked.
import { useMemo, useState } from 'react';
import {
  formulaAddClause,
  formulaAddLiteral,
  formulaAddVariable,
  formulaFlip,
  formulaRemoveClause,
  formulaRemoveLiteral,
  formulaScene,
  type EditOp,
  type FactBlock,
  type FormulaSpec,
  type GroundFact,
  type Problem,
} from '@gadgetlab/core';
import { applyOps, clearPainted, paintInstance, stepWitness, useCanvas } from './state';

export function FormulaView({
  block,
  problem,
  facts,
  editable,
  spec,
  witness,
  readOnlyTitle,
}: {
  block: FactBlock | undefined;
  problem: Problem;
  facts: GroundFact[] | string[];
  editable: boolean;
  spec: FormulaSpec;
  /** A witness to colour by, when the caller paints (the reduction viewer). */
  witness?: string[] | undefined;
  /** For a read-only formula (the reduction viewer): its caption. */
  readOnlyTitle?: string;
}) {
  const painted = useCanvas((s) => s.painted);
  const busy = useCanvas((s) => s.busy);
  const keys = useMemo(() => facts.map((f) => (typeof f === 'string' ? f : f.key)), [facts]);
  const derived = new Set(
    facts.flatMap((f) => (typeof f !== 'string' && f.derived ? [f.key] : [])),
  );
  const atoms = witness ?? (block && painted?.block === block.name ? painted.atoms : undefined);
  const scene = useMemo(() => formulaScene(spec, keys, atoms), [spec, keys, atoms]);
  const [adding, setAdding] = useState<string | null>(null);
  const allVars = scene.groups.flatMap((g) => g.variables.map((v) => v.name));
  const edit = (ops: EditOp[]) => editable && applyOps(ops);
  const value = (v: boolean | undefined) => (v === undefined ? '' : v ? ' fv-true' : ' fv-false');

  return (
    <div className="fv" data-testid="formula-view" aria-label={readOnlyTitle ?? 'Formula'}>
      {readOnlyTitle && <p className="muted small">{readOnlyTitle}</p>}
      {block?.kind === 'instance' && !readOnlyTitle && (
        <div className="row fv-tools">
          <button onClick={() => void paintInstance()} disabled={busy} data-testid="solve-instance">
            Solve
          </button>
          {painted?.block === block.name && (
            <>
              {painted.list && painted.list.length > 1 && (
                <>
                  <button onClick={() => stepWitness(-1)} aria-label="Previous solution">
                    ‹
                  </button>
                  <span className="small muted">
                    solution {(painted.index ?? 0) + 1} of {painted.list.length}
                    {painted.complete ? '' : '+'}
                  </span>
                  <button onClick={() => stepWitness(1)} aria-label="Next solution">
                    ›
                  </button>
                </>
              )}
              <button onClick={clearPainted}>Clear</button>
            </>
          )}
        </div>
      )}
      <div className="fv-groups">
        {scene.groups.map((g, k) => (
          <div key={g.pred} className="fv-group" data-testid={`fv-group-${g.pred}`}>
            <span className="muted small">{g.pred}</span>
            {g.variables.map((v) => (
              <span
                key={v.name}
                className={`fv-var${value(v.value)}`}
                title={v.value === undefined ? v.name : `${v.name} = ${v.value ? 'true' : 'false'}`}
                data-testid={`fv-var-${v.name}`}
              >
                {v.name}
              </span>
            ))}
            {editable && (
              <button
                className="link small"
                onClick={() => edit(formulaAddVariable(spec, scene, k))}
                data-testid={`fv-add-var-${g.pred}`}
              >
                + variable
              </button>
            )}
          </div>
        ))}
      </div>
      <ol className="fv-clauses">
        {scene.clauses.map((c) => (
          <li
            key={c.name}
            className={`fv-clause${c.satisfied === undefined ? '' : c.satisfied ? ' fv-sat' : ' fv-unsat'}`}
            data-testid={`fv-clause-${c.name}`}
          >
            <span className="fv-name">{c.name}</span>
            <span className="fv-lits">
              {c.literals.length === 0 && <span className="muted small">(empty clause)</span>}
              {c.literals.map((l, k) => {
                const locked = derived.has(l.fact) || !editable;
                return (
                  <span key={l.fact} className="fv-lit-wrap">
                    {k > 0 && <span className="fv-or">∨</span>}
                    <button
                      className={`fv-lit${value(l.value)}`}
                      disabled={locked}
                      onClick={() => edit(formulaFlip(spec, l, c.name))}
                      title={
                        locked
                          ? `${l.fact}${derived.has(l.fact) ? ' (written by a rule)' : ''}`
                          : `${l.fact}: click to flip the sign`
                      }
                      data-testid={`fv-lit-${l.fact}`}
                    >
                      {l.positive ? '' : '¬'}
                      {l.variable}
                    </button>
                    {!locked && (
                      <button
                        className="fv-x"
                        onClick={() => edit(formulaRemoveLiteral(l))}
                        aria-label={`Remove ${l.fact}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                );
              })}
            </span>
            {editable && (
              <span className="fv-actions">
                {adding === c.name ? (
                  <select
                    autoFocus
                    defaultValue=""
                    onChange={(e) => {
                      const [sign, v] = e.target.value.split(' ');
                      if (v) edit(formulaAddLiteral(spec, scene, c.name, v, sign === '+'));
                      setAdding(null);
                    }}
                    onBlur={() => setAdding(null)}
                    data-testid={`fv-pick-${c.name}`}
                    aria-label="Literal to add"
                  >
                    <option value="" disabled>
                      literal…
                    </option>
                    {allVars.flatMap((v) => [
                      <option key={`+${v}`} value={`+ ${v}`}>
                        {v}
                      </option>,
                      <option key={`-${v}`} value={`- ${v}`}>
                        ¬{v}
                      </option>,
                    ])}
                  </select>
                ) : (
                  <button
                    className="link small"
                    onClick={() => setAdding(c.name)}
                    disabled={allVars.length === 0}
                    data-testid={`fv-add-lit-${c.name}`}
                  >
                    + literal
                  </button>
                )}{' '}
                <button
                  className="link small"
                  onClick={() => edit(formulaRemoveClause(spec, c))}
                  aria-label={`Remove clause ${c.name}`}
                >
                  remove
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {scene.clauses.length === 0 && <p className="muted small">No clauses.</p>}
      {editable && (
        <button onClick={() => edit(formulaAddClause(spec, scene))} data-testid="fv-add-clause">
          + clause
        </button>
      )}
      {scene.painted && (
        <p className="small muted" data-testid="fv-summary">
          {scene.clauses.filter((c) => c.satisfied).length} of {scene.clauses.length} clauses
          satisfied
        </p>
      )}
      <span hidden>{problem.name}</span>
    </div>
  );
}
