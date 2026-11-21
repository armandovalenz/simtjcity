// KpiCard (design 01 "Métricas"): a label, one value and an optional note. Render inside a <dl>.
// The caller passes a real value or an empty-state text; this component never formats a number.
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';

export interface KpiCardProps {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  className?: string;
}

export function KpiCard({ label, value, note, className }: KpiCardProps): ReactElement {
  return (
    <div
      className={cx('rounded-lg border border-line bg-raised p-4 hover:shadow-raised', className)}
    >
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="m-0 mt-1 font-headline text-3xl font-normal leading-tight text-on-surface">
        {value}
      </dd>
      {note === undefined ? null : <dd className="m-0 mt-1 text-xs text-muted">{note}</dd>}
    </div>
  );
}
