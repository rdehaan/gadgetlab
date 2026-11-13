// The small inline form that asks for the value arguments of a fact (spec §8:
// "Value arguments are requested in a small inline form"). Sort values are a
// choice, integers a number field; element arguments are already filled in by
// the canvas, or typed in the fact table.
import { useState } from 'react';
import { showTerm, type EditOp, type Point, type PredDecl, type Problem } from '@gadgetlab/core';

export interface PendingFact {
  decl: PredDecl;
  /** The arguments known so far; null where the form must ask. */
  args: (string | null)[];
  /** Where to show the form, in canvas pixels. */
  at: Point;
  /** Values to start from, when an existing fact is edited. */
  initial?: string[];
  /** Further operations to apply with the new fact, such as its position. */
  extra?: EditOp[];
  /** The fact this one replaces. */
  replace?: string;
}

export function sortValues(problem: Problem, sort: string): string[] {
  return (problem.sorts.get(sort) ?? []).map(showTerm);
}

/** The value a cell starts with for a sort. */
export function defaultValue(problem: Problem, sort: string): string {
  if (sort === 'int') return '1';
  if (sort === 'elem') return '';
  return sortValues(problem, sort)[0] ?? '';
}

export function validValue(problem: Problem, sort: string, v: string): boolean {
  if (sort === 'int') return /^-?[0-9]+$/.test(v.trim());
  if (sort === 'elem') return v.trim() !== '';
  return sortValues(problem, sort).includes(v);
}

export function ValueInput({
  problem,
  sort,
  value,
  onChange,
  label,
  autoFocus,
  disabled,
}: {
  problem: Problem;
  sort: string;
  value: string;
  onChange: (v: string) => void;
  label: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  if (sort !== 'int' && sort !== 'elem') {
    return (
      <select
        aria-label={label}
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {!sortValues(problem, sort).includes(value) && <option value={value}>{value}</option>}
        {sortValues(problem, sort).map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      aria-label={label}
      type="text"
      inputMode={sort === 'int' ? 'numeric' : 'text'}
      className={sort === 'int' ? 'num' : ''}
      value={value}
      autoFocus={autoFocus}
      disabled={disabled}
      aria-invalid={!validValue(problem, sort, value)}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function FactForm({
  problem,
  pending,
  onSubmit,
  onCancel,
}: {
  problem: Problem;
  pending: PendingFact;
  onSubmit: (args: string[]) => void;
  onCancel: () => void;
}) {
  const { decl } = pending;
  const [values, setValues] = useState<string[]>(() =>
    decl.args.map(
      (sort, k) => pending.args[k] ?? pending.initial?.[k] ?? defaultValue(problem, sort),
    ),
  );
  const asked = decl.args.flatMap((_, k) => (pending.args[k] === null ? [k] : []));
  const ok = asked.every((k) => validValue(problem, decl.args[k]!, values[k]!));
  return (
    <form
      className="cv-form"
      data-testid="fact-form"
      style={{ left: pending.at.x + 10, top: pending.at.y + 10 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit(values.map((v) => v.trim()));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
        e.stopPropagation();
      }}
    >
      <code>
        {decl.name}(
        {decl.args.map((_, k) => (pending.args[k] === null ? '…' : pending.args[k])).join(',')})
      </code>
      {asked.map((k, j) => (
        <label key={k}>
          <span className="muted small">
            {decl.args[k]} (argument {k + 1})
          </span>
          <ValueInput
            problem={problem}
            sort={decl.args[k]!}
            value={values[k]!}
            label={`${decl.name} argument ${k + 1}`}
            autoFocus={j === 0}
            onChange={(v) => setValues(values.map((x, i) => (i === k ? v : x)))}
          />
        </label>
      ))}
      <span className="row">
        <button type="submit" className="primary" disabled={!ok}>
          {pending.replace ? 'Change' : 'Add'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </span>
    </form>
  );
}
