import { statusLabel, type ObjectState } from '@gadgetlab/core';

/** A status as a badge: the §2 wording, plus whether a job is queued or running. */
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
  const label = text ?? statusLabel(state.status);
  const title = [label, state.note, busy].filter(Boolean).join(' · ');
  return (
    <span
      className={`wb-badge s-${state.status}${busy ? ' busy' : ''}${compact ? ' compact' : ''}`}
      data-testid={`status-${state.name}`}
      data-status={state.status}
      title={title}
      // the compact form is a symbol: say the status in words to screen readers
      {...(compact ? { role: 'img', 'aria-label': title } : {})}
    >
      {compact ? shortLabel(state.status) : label}
      {busy && !compact ? ' …' : ''}
    </span>
  );
}

function shortLabel(s: ObjectState['status']): string {
  switch (s) {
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
