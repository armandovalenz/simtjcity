// Stored_Run_View (Requirement 13): the status from `GET /runs/{runId}`, labelled as stored. It
// opens no connection, renders no Connection_Indicator, no "Reconnect" button and no telemetry
// text, and never sets `LIVE`.
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';
import { Banner, ErrorMessage, Panel, getEventBus, useT } from '../../../shared';
import { isTerminalStatus } from '../model/displayed-state';
import { OutcomeCopy } from './OutcomeCopy';
import { ReplayLink } from './ReplayLink';
import { RunStepper } from './RunStepper';
import { DT_CLASS, H1_CLASS, NOTE_CLASS, PAGE_CLASS } from './styles';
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
    <div className={PAGE_CLASS}>
      <h1 tabIndex={-1} className={H1_CLASS}>
        {t('realtime.title')}
      </h1>
      {state.kind === 'loading' ? <Banner role="status">{t('common.loading')}</Banner> : null}
      {state.kind === 'error' ? <ErrorMessage error={state.error} onRetry={retry} /> : null}
      {run !== null ? (
        <>
          <Panel as="div">
            <dl className="m-0 grid gap-2">
              <dt className={DT_CLASS}>{t('realtime.storedStatus')}</dt>
              <dd className="m-0">
                <RunStepper status={run.status} />
              </dd>
            </dl>
          </Panel>
          {!isTerminalStatus(run.status) && reason === 'role' ? (
            <Banner role={null} className="grid gap-1">
              <p className="m-0">{t('realtime.liveUnavailableForRole')}</p>
              <p className="m-0">{t('realtime.replayOpensWhenFinished')}</p>
            </Banner>
          ) : null}
          {!isTerminalStatus(run.status) && reason === 'notConnected' ? (
            <Banner role={null}>{t('realtime.liveNotConnected')}</Banner>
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
      <p className={NOTE_CLASS}>{t('realtime.simulationOutputNote')}</p>
    </div>
  );
}
