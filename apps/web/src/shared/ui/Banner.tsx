// Banner (ADR-012): a bordered message block. `tone="danger"` is for errors and carries
// role="alert"; `info` is a status. A prefix label keeps color from being the only cue.
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';

export type BannerTone = 'info' | 'danger';

const TONE: Readonly<Record<BannerTone, string>> = {
  info: 'border-primary bg-primary-container text-on-primary-container',
  danger: 'border-danger-text bg-danger-container text-on-danger-container',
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
      className={cx('rounded-md border border-l-4 px-4 py-3 text-sm', TONE[tone], className)}
    >
      {children}
    </div>
  );
}
