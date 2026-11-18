// Final copy for FAILED and CANCELLED runs (6.4, 6.5), shared by the live and stored views.
import type { FailureCategory } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { Banner, useT } from '../../../shared';

const CANCELLED_GLYPH = '⊘';
const FAILED_GLYPH = '✕';

export type OutcomeCopyProps =
  | { kind: 'failed'; failureCategory: FailureCategory; correlationId: string }
  | { kind: 'cancelled' };

export function OutcomeCopy(props: OutcomeCopyProps): ReactElement {
  const t = useT();
  if (props.kind === 'cancelled') {
    return (
      <Banner role={null}>
        <p className="m-0 font-medium">
          <span aria-hidden="true">{CANCELLED_GLYPH} </span>
          {t('realtime.runCancelled')}
        </p>
      </Banner>
    );
  }
  return (
    <Banner tone="danger" role={null} className="grid gap-1">
      <p className="m-0 font-semibold text-danger-text">
        <span aria-hidden="true">{FAILED_GLYPH} </span>
        {t('realtime.runFailed')}
      </p>
      <p className="m-0">{t(`realtime.failure.${props.failureCategory}`)}</p>
      <p className="m-0 font-mono text-xs text-muted">
        {t('errors.reference', { correlationId: props.correlationId })}
      </p>
    </Banner>
  );
}
