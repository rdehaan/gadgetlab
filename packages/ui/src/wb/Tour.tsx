// The guided tour of a gallery example (spec §8, "First-run experience"): a
// panel beside the workbench, never a modal, so that every step is carried
// out in the real app. Whether a step is done is decided by core, from the
// check results.
import { useEffect, useState, type ReactNode } from 'react';
import { tourStepDone } from '@gadgetlab/core';
import { endTour, setConsoleOpen, tourDoEdit, tourGo, useWb } from './store';

/** Step text: `code` in backquotes and **strong** in double asterisks. */
function rich(text: string): ReactNode[] {
  return text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .map((part, k) =>
      part.startsWith('`') ? (
        <code key={k}>{part.slice(1, -1)}</code>
      ) : part.startsWith('**') ? (
        <strong key={k}>{part.slice(2, -2)}</strong>
      ) : (
        part
      ),
    );
}

export function Tour() {
  const tour = useWb((s) => s.tour);
  const objects = useWb((s) => s.snap.objects);
  // an error belongs to the step it happened on
  const [failed, setFailed] = useState<{ step: number; text: string } | null>(null);

  // point at the part of the workbench the step is about
  const anchor = tour?.entry.tour[tour.step]?.anchor;
  // while the tour is open, the results panel can scroll its end above the tour's panel
  const open = tour !== null;
  useEffect(() => {
    const root = document.querySelector('.wb');
    if (!root || !open) return;
    root.setAttribute('data-tour-open', '');
    return () => root.removeAttribute('data-tour-open');
  }, [open]);
  useEffect(() => {
    const root = document.querySelector('.wb');
    if (!root || !anchor) return;
    root.setAttribute('data-tour-anchor', anchor);
    if (anchor === 'console' && !useWb.getState().consoleOpen) setConsoleOpen(true);
    return () => root.removeAttribute('data-tour-anchor');
  }, [anchor]);

  if (!tour) return null;
  const steps = tour.entry.tour;
  const step = steps[tour.step]!;
  const done = tourStepDone(
    step,
    objects.map((o) => ({
      name: o.name,
      status: o.status,
      current: o.current,
      ...(o.report?.relation ? { relation: o.report.relation } : {}),
    })),
  );
  const last = tour.step === steps.length - 1;
  const error = failed?.step === tour.step ? failed.text : null;
  return (
    <aside className="wb-tour" role="region" aria-label="Guided tour" data-testid="tour">
      <header>
        <span className="muted small" data-testid="tour-progress">
          Tour · step {tour.step + 1} of {steps.length}
        </span>
        <button className="wb-link" onClick={endTour} aria-label="Close the tour">
          Close
        </button>
      </header>
      <h2 data-testid="tour-title">{step.title}</h2>
      <p>{rich(step.text)}</p>
      <p className="small" role="status" aria-live="polite" data-testid="tour-status">
        {step.done ? (
          done ? (
            <span className="wb-ok">Done ✓</span>
          ) : (
            <span className="muted">Not done yet.</span>
          )
        ) : (
          ''
        )}
      </p>
      {error && (
        <p className="wb-alert small" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button onClick={() => tourGo(tour.step - 1)} disabled={tour.step === 0}>
          Back
        </button>
        {step.edit && !done && (
          <button
            data-testid="tour-do"
            title="Makes this step's change to the text for you"
            onClick={() => {
              const at = tour.step;
              void tourDoEdit().then((text) => setFailed(text ? { step: at, text } : null));
            }}
          >
            Do it for me
          </button>
        )}
        <button
          className={!step.done || done ? 'primary' : ''}
          data-testid="tour-next"
          onClick={() => tourGo(tour.step + 1)}
        >
          {last ? 'Finish' : step.done && !done ? 'Skip' : 'Next'}
        </button>
      </div>
    </aside>
  );
}
