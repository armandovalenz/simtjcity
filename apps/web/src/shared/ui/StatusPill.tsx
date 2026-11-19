// StatusPill: a status as text with a dot, never color alone. Not a truthfulness chip; those are
// `DataChip`.
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';

export type StatusTone = 'neutral' | 'danger';

export function StatusPill({
  tone = 'neutral',
  children,
}: {
  tone?: StatusTone;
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
      <span aria-hidden="true" className="inline-block size-2 rounded-full border border-current" />
      {children}
    </span>
  );
}
