// The problem wizard (M14): pick a shape, name the predicates, choose the
// witness, and add a complete problem to the project, with an encoding
// skeleton, a reference to fill in, known-answer stubs and a test on the
// problem. The text is core's `scaffoldProblem`; this dialog only collects the
// options and inserts the result at the end of the project file.
import { useMemo, useState } from 'react';
import {
  scaffoldError,
  scaffoldLabels,
  scaffoldProblem,
  scaffoldRoles,
  type ScaffoldShape,
  type ScaffoldWitness,
} from '@gadgetlab/core';
import { Dialog } from './Dialog';
import { getEditorBridge, log, openTab, reparseNow, setDialog, useWb } from './store';

export function NewProblemDialog() {
  const project = useWb((s) => s.project);
  const labels = useMemo(() => scaffoldLabels(), []);
  const [name, setName] = useState('myproblem');
  const [shape, setShape] = useState<ScaffoldShape>('graph');
  const [witness, setWitness] = useState<ScaffoldWitness>('subset');
  const [names, setNames] = useState<Record<string, string>>({});
  const roles = scaffoldRoles(shape);
  const opts = { name, shape, witness, names };
  const clash = [name, `${name}_yes`, `${name}_no`, `${name}_encoding`].find((n) =>
    project.byName.has(n),
  );
  const problem =
    scaffoldError(opts) ??
    (clash ? `the project already has a block named \`${clash}\`` : undefined);
  const text = problem ? '' : scaffoldProblem(opts);

  const add = async () => {
    if (problem) return;
    const root = project.files[0];
    const end = root ? root.text.length : 0;
    const before = root && !root.text.endsWith('\n') ? '\n' : '';
    getEditorBridge()?.insert(end, `${before}\n${text}`);
    await reparseNow();
    log(`Added problem ${name}, with known-answer stubs and a test on it`);
    setDialog(null);
    openTab(name, true);
  };

  return (
    <Dialog label="New problem" onClose={() => setDialog(null)}>
      <h2>New problem</h2>
      <p className="small muted">
        Pick a shape and a kind of witness. The problem comes with an encoding skeleton whose
        constraints are <code>% TODO</code> lines, a reference to fill in, two known answers and a
        test that compares the encoding with the reference.{' '}
        <a href="#help=guide/trust">Writing a problem you can trust</a>
      </p>
      <div className="np-form">
        <label>
          Name{' '}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-autofocus
            data-testid="np-name"
            spellCheck={false}
          />
        </label>
        <label>
          Shape{' '}
          <select
            value={shape}
            onChange={(e) => (setShape(e.target.value as ScaffoldShape), setNames({}))}
            data-testid="np-shape"
          >
            {labels.shapes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Witness{' '}
          <select
            value={witness}
            onChange={(e) => setWitness(e.target.value as ScaffoldWitness)}
            data-testid="np-witness"
          >
            {labels.witnesses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Predicate names</legend>
          {roles.map((r) => (
            <label key={r.role} title={r.doc}>
              {r.role}{' '}
              <input
                value={names[r.role] ?? r.name}
                onChange={(e) => setNames({ ...names, [r.role]: e.target.value })}
                data-testid={`np-pred-${r.role}`}
                spellCheck={false}
              />
            </label>
          ))}
          <label>
            witness{' '}
            <input
              value={names.witness ?? labels.witnesses.find((w) => w.id === witness)!.name}
              onChange={(e) => setNames({ ...names, witness: e.target.value })}
              data-testid="np-pred-witness"
              spellCheck={false}
            />
          </label>
        </fieldset>
      </div>
      {problem ? (
        <p className="v-false small" data-testid="np-error">
          {problem}
        </p>
      ) : (
        <pre className="np-preview" data-testid="np-preview" aria-label="Preview">
          {text}
        </pre>
      )}
      <div className="row">
        <button
          className="primary"
          onClick={() => void add()}
          disabled={Boolean(problem)}
          data-testid="np-add"
        >
          Add to project
        </button>
        <button onClick={() => setDialog(null)}>Cancel</button>
      </div>
    </Dialog>
  );
}
