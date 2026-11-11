// Stored_Run_View (Requirement 13): the status from `GET /runs/{runId}`, labelled as stored. It
// opens no connection, renders no Connection_Indicator, no "Reconnect" button and no telemetry
// text, and never sets `LIVE`.
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';
import { ErrorMessage, getEventBus, useT } from '../../../shared';
import { isTerminalStatus } from '../model/displayed-state';
import { OutcomeCopy } from './OutcomeCopy';
import { ReplayLink } from './ReplayLink';
import { useStoredRun } from './useStoredRun';

export interface StoredRunViewProps {
  runId: string;
  /**
   * `role`: the Live_Permission_Check denied this role (13). `notConnected`: live access is
   * allowed but no controller is started for this run (14.10).
   */
  reason: 'role' | 'notConnected';
}

export function StoredRunView({ runId, reason }: StoredRunViewProps): ReactElement {
  const t = useT();
  const { state, retry } = useStoredRun(runId);
  const emittedFor = useRef<string | null>(null);

  const run = state.kind === 'ready' ? state.run : null;
  const replayReady = run?.status === 'SUCCEEDED' && run.resultManifestS3Key !== undefined;
  useEffect(() => {
    // 13.7: once per run, and only for the role-denied view (the controller emits otherwise).
    if (reason !== 'role' || run === null || !replayReady) return;
    if (emittedFor.current === run.runId) return;
    emittedFor.current = run.runId;
    getEventBus().emit('realtime.replayReady', {
      runId: run.runId,
      projectId: run.projectId,
      correlationId: run.correlationId,
    });
  }, [reason, run, replayReady]);

  return (
    <div>
      <h1 tabIndex={-1}>{t('realtime.title')}</h1>
      {state.kind === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {state.kind === 'error' ? <ErrorMessage error={state.error} onRetry={retry} /> : null}
      {run !== null ? (
        <>
          <dl>
            <dt>{t('realtime.storedStatus')}</dt>
            <dd>{t(`realtime.status.${run.status}`)}</dd>
          </dl>
          {!isTerminalStatus(run.status) && reason === 'role' ? (
            <>
              <p>{t('realtime.liveUnavailableForRole')}</p>
              <p>{t('realtime.replayOpensWhenFinished')}</p>
            </>
          ) : null}
          {!isTerminalStatus(run.status) && reason === 'notConnected' ? (
            <p>{t('realtime.liveNotConnected')}</p>
          ) : null}
          {run.status === 'FAILED' ? (
            <OutcomeCopy
              kind="failed"
              failureCategory={run.failure?.category ?? 'INFRASTRUCTURE_ERROR'}
              correlationId={run.correlationId}
            />
          ) : null}
          {run.status === 'CANCELLED' ? <OutcomeCopy kind="cancelled" /> : null}
          {replayReady ? <ReplayLink projectId={run.projectId} runId={run.runId} /> : null}
        </>
      ) : null}
      <p>{t('realtime.simulationOutputNote')}</p>
    </div>
  );
}
