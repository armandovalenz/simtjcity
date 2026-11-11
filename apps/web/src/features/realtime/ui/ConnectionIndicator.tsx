// Connection_Indicator (9.4, 4.8): state by text; the icon is a supplement and `aria-hidden`.
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import { commandsFor } from '../client/registry';

export interface ConnectionIndicatorProps {
  runId: string;
  connection: RunStateSnapshot['connection'];
}

const ICON = { connected: '●', reconnecting: '◐', offline: '○' } as const;

export function ConnectionIndicator({ runId, connection }: ConnectionIndicatorProps): ReactElement {
  const t = useT();
  if (connection === null) {
    return <span>{t('realtime.connection.offline')}</span>;
  }
  const text =
    connection.kind === 'connected'
      ? t('realtime.connection.connected')
      : connection.kind === 'reconnecting'
        ? t('realtime.connection.reconnectingAttempt', { n: String(connection.attempt) })
        : t('realtime.connection.offline');
  return (
    <span>
      <span aria-hidden="true">{ICON[connection.kind]}</span> <span>{text}</span>
      {connection.kind === 'offline' ? (
        <>
          {' '}
          <button
            type="button"
            onClick={() => {
              commandsFor(runId)?.reconnect();
            }}
          >
            {t('realtime.reconnect')}
          </button>
        </>
      ) : null}
    </span>
  );
}
