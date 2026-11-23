// Final copy for FAILED and CANCELLED runs (6.4, 6.5), shared by the live and stored views.
import type { FailureCategory } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { Banner, Icon, useT } from '../../../shared';

export type OutcomeCopyProps =
  | { kind: 'failed'; failureCategory: FailureCategory; correlationId: string }
  | { kind: 'cancelled' };

export function OutcomeCopy(props: OutcomeCopyProps): ReactElement {
  const t = useT();
  if (props.kind === 'cancelled') {
    return (
      <Banner role={null}>
        <p className="m-0 inline-flex items-center gap-2 font-medium">
          <Icon name="x" />
          {t('realtime.runCancelled')}
        </p>
      </Banner>
    );
  }
  return (
    <Banner tone="danger" role={null} className="grid gap-1">
      <p className="m-0 inline-flex items-center gap-2 font-semibold text-danger-text">
        <Icon name="alert-circle" />
        {t('realtime.runFailed')}
      </p>
      <p className="m-0">{t(`realtime.failure.${props.failureCategory}`)}</p>
      <p className="m-0 font-mono text-xs text-muted">
        {t('errors.reference', { correlationId: props.correlationId })}
      </p>
    </Banner>
  );
}
