// Truthfulness chips (product.md rules 1 to 3): the label is always spelled out as text, with
// a dot as a second, non-color cue. They only style text the caller passes in; wording comes from
// the i18n catalog.
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';

export type DataChipKind = 'live' | 'replay' | 'synthetic' | 'simulated';

const KIND: Readonly<Record<DataChipKind, string>> = {
  live: 'bg-live-bg text-live-fg border-live-fg',
  replay: 'bg-replay-bg text-replay-fg border-replay-fg',
  synthetic: 'bg-synthetic-bg text-synthetic-fg border-synthetic-fg',
  simulated: 'bg-simulated-bg text-simulated-fg border-simulated-fg',
};

/** LIVE is a filled dot; every other chip is a hollow ring, so LIVE differs without color. */
const DOT: Readonly<Record<DataChipKind, string>> = {
  live: 'bg-current',
  replay: 'border border-current',
  synthetic: 'border border-current',
  simulated: 'border border-current',
};

export interface DataChipProps {
  kind: DataChipKind;
  className?: string;
  children: ReactNode;
}

export function DataChip({ kind, className, children }: DataChipProps): ReactElement {
  return (
    <span
      data-chip={kind}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide',
        KIND[kind],
        className,
      )}
    >
      <span aria-hidden="true" className={cx('inline-block size-2 rounded-full', DOT[kind])} />
      {children}
    </span>
  );
}
