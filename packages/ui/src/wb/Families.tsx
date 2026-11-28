// Families of instances (M21): a preview of a test's family, without running
// the test, and the panel of a generator block. The family is core's
// (`previewFamily`); the panel only shows it.
import { useState } from 'react';
import { composeContext, previewFamily, type Generator, type Test } from '@gadgetlab/core';
import { HelpIcon } from './Results';
import { engineFor, openTab, useWb } from './store';

type Preview = Awaited<ReturnType<typeof previewFamily>>;

/** A button that shows the first instances of a test's family. */
export function FamilyPreview({ test }: { test: Test }) {
  const [state, setState] = useState<'idle' | 'busy' | Preview>('idle');
  const run = async () => {
    const { project, limits } = useWb.getState();
    setState('busy');
    setState(
      await previewFamily(test, composeContext(project, engineFor('interactive'), { limits })),
    );
  };
  return (
    <div className="small" data-testid={`family-preview-${test.name}`}>
      <button
        className="link"
        onClick={() => void run()}
        disabled={state === 'busy'}
        title="Generate the first instances of the family, without running the test"
      >
        {state === 'busy'
          ? 'generating…'
          : state === 'idle'
            ? 'Preview the instances'
            : 'Preview again'}
      </button>
      {typeof state === 'object' && (
        <div className="family-preview" data-testid="family-preview">
          {state.message ? (
            <p className="v-false">{state.message}</p>
          ) : (
            <>
              <p className="muted">
                {state.total} instance{state.total === 1 ? '' : 's'}
                {state.complete ? ' (all the generator has)' : ' (up to the limit)'}
                {state.instances.length < state.total
                  ? `; the first ${state.instances.length}:`
                  : ':'}
              </p>
              <ol>
                {state.instances.map((facts, k) => (
                  <li key={k}>
                    <code>{facts.map((f) => `${f}.`).join(' ') || '(no facts)'}</code>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The panel of a generator block: its constants and the tests that use it. */
export function GeneratorPanel({ block }: { block: Generator }) {
  const project = useWb((s) => s.project);
  const sub = block.subs.find((s) => s.name === 'instances');
  const consts = [
    ...(sub?.masked ?? '').matchAll(/#const\s+([a-z][A-Za-z0-9_]*)\s*=\s*(-?\d+)/g),
  ].map((m) => `${m[1]} = ${m[2]}`);
  const tests = project.blocks.filter(
    (b): b is Test => b.kind === 'test' && b.instancesFrom?.[0]?.name === block.name,
  );
  return (
    <>
      <h2 className="wb-results-title">
        {block.name} <span className="muted small">generator</span>{' '}
        <HelpIcon page="guide/families" />
      </h2>
      <p className="small muted">
        A family of instances. A test uses it with{' '}
        <code>
          instances from{' '}
          {block.readOnly && block.file.name.startsWith('std:') ? block.file.name : block.name}
          {consts.length ? ` with ${consts.join(', ')}` : ''}.
        </code>
        {consts.length ? ` Its constants and their defaults: ${consts.join(', ')}.` : ''}
      </p>
      <section className="wb-section" aria-label="Tests">
        <h3>Tests that use it</h3>
        {tests.length === 0 && <p className="muted small">None yet.</p>}
        {tests.map((t) => (
          <div key={t.name}>
            <button className="wb-link" onClick={() => openTab(t.name, true)}>
              {t.name}
            </button>
            {t.generatorConsts?.length ? (
              <span className="muted small">
                {' '}
                with {t.generatorConsts.map((c) => `${c.name} = ${c.value}`).join(', ')}
              </span>
            ) : null}
            <FamilyPreview test={t} />
          </div>
        ))}
      </section>
    </>
  );
}
