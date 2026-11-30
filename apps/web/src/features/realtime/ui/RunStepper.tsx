// Run lifecycle stepper (design 05-run-progress). The status is conveyed by an icon and by text,
// never by color alone; the icons are `aria-hidden` and the current step carries
// `aria-current="step"`. A FAILED or CANCELLED run shows no step as reached and ends in a
// distinct terminal item, so it never reads like a success.
import type { RunStatus } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { Icon, cx, useT, type IconName } from '../../../shared';
// Not yet re-exported from the shared barrel (web-shell-agent owns it); import from its module.
import { InProgressIcon } from '../../../shared/icons';

const PATH: readonly RunStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
];

type StepState = 'done' | 'current' | 'pending' | 'succeeded' | 'failed' | 'cancelled';

const GLYPH: Readonly<Record<StepState, IconName>> = {
  done: 'check',
  current: 'activity', // rendered as the shared heartbeat, see below
  pending: 'minus',
  succeeded: 'check-circle',
  failed: 'alert-circle',
  cancelled: 'x',
};

const MARKER: Readonly<Record<StepState, string>> = {
  done: 'border-line-strong bg-sunken text-on-surface',
  current: 'border-primary bg-primary text-on-primary',
  pending: 'border-line bg-raised text-muted',
  succeeded: 'border-primary bg-primary text-on-primary',
  failed: 'border-danger bg-danger text-on-danger',
  cancelled: 'border-line-strong bg-overlay text-on-surface',
};

const TEXT: Readonly<Record<StepState, string>> = {
  done: 'text-on-surface',
  current: 'font-semibold text-on-surface',
  pending: 'text-muted',
  succeeded: 'font-semibold text-on-surface',
  failed: 'font-semibold text-danger-text',
  cancelled: 'font-semibold text-on-surface',
};

function stateOf(step: RunStatus, status: RunStatus | null): StepState {
  if (status === null) return 'pending';
  if (status === 'FAILED' || status === 'CANCELLED') return 'pending';
  if (status === 'SUCCEEDED') return 'done';
  const at = PATH.indexOf(status);
  const index = PATH.indexOf(step);
  if (index < at) return 'done';
  return index === at ? 'current' : 'pending';
}

export function RunStepper({ status }: { status: RunStatus | null }): ReactElement {
  const t = useT();
  const last: RunStatus =
    status === 'FAILED' || status === 'CANCELLED' || status === 'SUCCEEDED' ? status : 'SUCCEEDED';
  const lastState: StepState =
    status === 'FAILED'
      ? 'failed'
      : status === 'CANCELLED'
        ? 'cancelled'
        : status === 'SUCCEEDED'
          ? 'succeeded'
          : 'pending';
  const items: ReadonlyArray<{ step: RunStatus; state: StepState }> = [
    ...PATH.map((step) => ({ step, state: stateOf(step, status) })),
    { step: last, state: lastState },
  ];
  return (
    <div data-run-stepper="" className="flex flex-wrap items-center gap-x-2 gap-y-2">
      {items.map(({ step, state }, i) => (
        <span
          key={step}
          data-step={step}
          data-state={state}
          aria-current={state === 'current' ? 'step' : undefined}
          className="inline-flex items-center gap-2"
        >
          {i > 0 ? <span aria-hidden="true" className="h-px w-4 bg-line-strong" /> : null}
          <span
            aria-hidden="true"
            className={cx(
              'inline-flex size-6 items-center justify-center rounded-full border text-xs',
              MARKER[state],
            )}
          >
            {state === 'current' ? (
              <InProgressIcon size={14} />
            ) : (
              <Icon name={GLYPH[state]} size={14} />
            )}
          </span>
          <span className={cx('text-sm', TEXT[state])}>{t(`realtime.status.${step}`)}</span>
        </span>
      ))}
    </div>
  );
}
