// Connection_Indicator (9.4, 4.8): state by text; the icon is a supplement and `aria-hidden`.
import type { ReactElement } from 'react';
import { Button, cx, useT } from '../../../shared';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import { commandsFor } from '../client/registry';

export interface ConnectionIndicatorProps {
  runId: string;
  connection: RunStateSnapshot['connection'];
}

const ICON = { connected: '●', reconnecting: '◐', offline: '○' } as const;

const WRAP = 'inline-flex flex-wrap items-center gap-2';
const PILL =
  'inline-flex items-center gap-2 rounded-sm border px-2 py-0.5 text-sm font-medium bg-sunken';
const PILL_TONE = {
  connected: 'border-line-strong text-on-surface',
  reconnecting: 'border-line-strong border-dashed text-on-surface',
  offline: 'border-danger-text text-danger-text',
} as const;

export function ConnectionIndicator({ runId, connection }: ConnectionIndicatorProps): ReactElement {
  const t = useT();
  if (connection === null) {
    return (
      <span className={WRAP}>
        <span className={cx(PILL, PILL_TONE.offline)}>
          <span aria-hidden="true">{ICON.offline}</span>
          <span>{t('realtime.connection.offline')}</span>
        </span>
      </span>
    );
  }
  const text =
    connection.kind === 'connected'
      ? t('realtime.connection.connected')
      : connection.kind === 'reconnecting'
        ? t('realtime.connection.reconnectingAttempt', { n: String(connection.attempt) })
        : t('realtime.connection.offline');
  return (
    <span className={WRAP}>
      <span className={cx(PILL, PILL_TONE[connection.kind])}>
        <span aria-hidden="true">{ICON[connection.kind]}</span> <span>{text}</span>
      </span>
      {connection.kind === 'offline' ? (
        <Button
          onClick={() => {
            commandsFor(runId)?.reconnect();
          }}
        >
          {t('realtime.reconnect')}
        </Button>
      ) : null}
    </span>
  );
}
