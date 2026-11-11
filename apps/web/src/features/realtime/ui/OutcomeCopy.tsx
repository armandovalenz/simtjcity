// Final copy for FAILED and CANCELLED runs (6.4, 6.5), shared by the live and stored views.
import type { FailureCategory } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useT } from '../../../shared';

export type OutcomeCopyProps =
  | { kind: 'failed'; failureCategory: FailureCategory; correlationId: string }
  | { kind: 'cancelled' };

export function OutcomeCopy(props: OutcomeCopyProps): ReactElement {
  const t = useT();
  if (props.kind === 'cancelled') {
    return (
      <section>
        <p>{t('realtime.runCancelled')}</p>
      </section>
    );
  }
  return (
    <section>
      <p>{t('realtime.runFailed')}</p>
      <p>{t(`realtime.failure.${props.failureCategory}`)}</p>
      <p>{t('errors.reference', { correlationId: props.correlationId })}</p>
    </section>
  );
}
