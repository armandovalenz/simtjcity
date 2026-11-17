// Banner (ADR-012): a bordered message block. `tone="danger"` is for errors and carries
// role="alert"; `info` is a status. A prefix label keeps color from being the only cue.
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';

export type BannerTone = 'info' | 'danger';

const TONE: Readonly<Record<BannerTone, string>> = {
  info: 'border-line-strong bg-label-bg text-label-fg',
  danger: 'border-danger-text bg-sunken text-on-surface',
};

export interface BannerProps {
  tone?: BannerTone;
  /** Overrides the default role: "alert" for danger, "status" for info. `null` sets no role. */
  role?: 'alert' | 'status' | null;
  className?: string;
  children: ReactNode;
}

export function Banner({ tone = 'info', role, className, children }: BannerProps): ReactElement {
  return (
    <div
      role={role === undefined ? (tone === 'danger' ? 'alert' : 'status') : (role ?? undefined)}
      className={cx('rounded-md border-l-4 border px-4 py-3 text-sm', TONE[tone], className)}
    >
      {children}
    </div>
  );
}
