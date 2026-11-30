// StatusPill: a status as text with a dot, never color alone. Not a truthfulness chip; those are
// `DataChip`.
import type { ReactElement, ReactNode } from 'react';
import { InProgressIcon } from '../icons/InProgressIcon';
import { cx } from './cx';

export type StatusTone = 'neutral' | 'danger';

export function StatusPill({
  tone = 'neutral',
  inProgress = false,
  children,
}: {
  tone?: StatusTone;
  /** Swaps the dot for the shared heartbeat icon. The text still carries the status. */
  inProgress?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium',
        tone === 'danger'
          ? 'border-danger-text bg-danger-container text-on-danger-container'
          : 'border-line bg-overlay text-on-surface',
      )}
    >
      {inProgress ? (
        <InProgressIcon size={14} />
      ) : (
        <span
          aria-hidden="true"
          className="inline-block size-2 rounded-full border border-current"
        />
      )}
      {children}
    </span>
  );
}
