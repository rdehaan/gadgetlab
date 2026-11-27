import { statusLabel, type ObjectState } from '@gadgetlab/core';

/**
 * A status as a badge: the §2 wording, or what is happening right now. A check that is running
 * says so, with its progress for a test; one that waits in the queue says Queued. A check that
 * has never run reads "Not run" rather than Stale: there is nothing stale about it yet.
 */
export function StatusBadge({
  state,
  compact = false,
  text,
}: {
  state: ObjectState;
  compact?: boolean;
  /** The wording to show instead of the bare status, such as `Tested (32 instances)`. */
  text?: string;
}) {
  const busy = state.running ? 'running' : state.queued ? 'queued' : undefined;
  const label = text ?? badgeLabel(state);
  const p = state.progress;
  const now =
    busy === 'running'
      ? `Running${p ? ` ${p.done}/${p.total}` : ''}`
      : busy === 'queued'
        ? 'Queued'
        : undefined;
  const title = [now, label, state.note].filter(Boolean).join(' · ');
  return (
    <span
      className={`wb-badge s-${state.status}${busy ? ` busy ${busy}` : ''}${compact ? ' compact' : ''}`}
      data-testid={`status-${state.name}`}
      data-status={state.status}
      data-busy={busy}
      title={title}
      // the compact form is a symbol: say the status in words to screen readers
      {...(compact ? { role: 'img', 'aria-label': title } : {})}
    >
      {compact ? (
        busy === 'running' ? (
          <span className="wb-spinner" aria-hidden="true" />
        ) : (
          shortLabel(state)
        )
      ) : (
        <>
          {busy === 'running' && <span className="wb-spinner" aria-hidden="true" />}
          {now ?? label}
        </>
      )}
    </span>
  );
}

/** The wording of a status, with "Not run" for a check that has no result at all. */
export function badgeLabel(state: ObjectState): string {
  return state.status === 'stale' && !state.report ? 'Not run' : statusLabel(state.status);
}

function shortLabel(state: ObjectState): string {
  switch (state.status) {
    case 'verified':
      return '✓';
    case 'verified-assuming-stubs':
      return '✓*';
    case 'refuted':
      return '✗';
    case 'ok':
      return '●';
    case 'stale':
      return '○';
    case 'unknown':
      return '?';
    case 'error':
      return '!';
    case 'blocked':
      return '⊘';
    case 'tested':
      return 'T';
    case 'not-checked':
      return '–';
  }
}
