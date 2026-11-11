// Run_Status_Panel (Requirements 4, 6, 9, 10, 13, 14.5, 14.10). Three views, chosen by the
// role-based live decision and the controller's snapshot:
//   denied                      -> Stored_Run_View (13)
//   allowed, snapshot present   -> live and final views, rendered from the snapshot only (14.5)
//   allowed, no snapshot        -> stored status plus "not connected", no connection (14.10)
// The panel never connects and never sets `LIVE`; the controller owns both.
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';
import {
  announce,
  claimSimulatedLabel,
  ErrorMessage,
  formatNumber,
  formatPercent,
  useCurrentRole,
  useLocale,
  useT,
} from '../../../shared';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import { commandsFor } from '../client/registry';
import {
  announcerStep,
  initialAnnouncerState,
  type Announcement,
  type AnnouncerInput,
  type AnnouncerState,
} from '../model/announcer';
import { decideLiveAccess } from '../model/live-access';
import { ConnectionIndicator } from './ConnectionIndicator';
import { OutcomeCopy } from './OutcomeCopy';
import { ReplayLink } from './ReplayLink';
import { StoredRunView } from './StoredRunView';
import { useRunState } from './useRunState';

export interface RunStatusPanelProps {
  projectId: string;
  runId?: string;
}

export function RunStatusPanel({ runId }: RunStatusPanelProps): ReactElement {
  const t = useT();
  const role = useCurrentRole();
  const snapshot = useRunState(runId ?? '');

  // 6.7: the panel's content is simulation output, so SIMULATED is claimed while it is mounted.
  useEffect(() => claimSimulatedLabel('realtime'), []);

  if (runId === undefined) {
    return (
      <div>
        <h1 tabIndex={-1}>{t('realtime.title')}</h1>
        <p role="status">{t('realtime.liveNotConnected')}</p>
      </div>
    );
  }
  if (!decideLiveAccess(role)) {
    return <StoredRunView runId={runId} reason="role" />;
  }
  if (snapshot === null) {
    return <StoredRunView runId={runId} reason="notConnected" />;
  }
  return <LiveRunView snapshot={snapshot} />;
}

/** Runs the announcement scheduler over successive snapshots (Requirement 10), polite priority. */
function useAnnouncements(snapshot: RunStateSnapshot): void {
  const t = useT();
  const [locale] = useLocale();
  const latest = useRef({ t, locale });
  latest.current = { t, locale };
  const slot = useRef<{ state: AnnouncerState; timer: number | null }>({
    state: initialAnnouncerState(),
    timer: null,
  });

  const { status, progressPercent } = snapshot.displayedState;
  const connection = snapshot.connection;
  const connectionKind = connection === null ? null : connection.kind;

  useEffect(() => {
    const s = slot.current;
    const speak = (a: Announcement): void => {
      const { t: tt, locale: loc } = latest.current;
      if (a.kind === 'status') {
        announce(tt('realtime.announce.status', { status: tt(`realtime.status.${a.status}`) }));
      } else if (a.kind === 'progress') {
        announce(tt('realtime.announce.progress', { percent: formatNumber(loc, a.milestone) }));
      } else {
        announce(tt(`realtime.announce.connection.${a.state}`));
      }
    };
    const step = (input: AnnouncerInput): void => {
      const now = performance.now();
      const result = announcerStep(s.state, input, now);
      s.state = result.state;
      result.speak.forEach(speak);
      if (s.timer !== null) window.clearTimeout(s.timer);
      s.timer = null;
      if (result.wakeAtMs !== null) {
        s.timer = window.setTimeout(
          () => {
            s.timer = null;
            step({ kind: 'tick' });
          },
          Math.max(0, result.wakeAtMs - now),
        );
      }
    };
    step({
      kind: 'state',
      status,
      progressPercent,
      connection: connectionKind === null ? null : connectionFrom(connectionKind),
    });
  }, [status, progressPercent, connectionKind]);

  useEffect(
    () => () => {
      const s = slot.current;
      if (s.timer !== null) window.clearTimeout(s.timer);
      s.timer = null;
    },
    [],
  );
}

/** The scheduler only reads the connection `kind`; the attempt number is irrelevant to it. */
function connectionFrom(
  kind: 'connected' | 'reconnecting' | 'offline',
): Extract<AnnouncerInput, { kind: 'state' }>['connection'] {
  if (kind === 'reconnecting') return { kind, attempt: 1 };
  return { kind };
}

function LiveRunView({ snapshot }: { snapshot: RunStateSnapshot }): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  useAnnouncements(snapshot);
  const d = snapshot.displayedState;
  const { runId, connection } = snapshot;

  if (d.phase === 'loadFailed' && d.error !== null) {
    return (
      <div>
        <h1 tabIndex={-1}>{t('realtime.title')}</h1>
        <ErrorMessage
          error={{
            envelope: {
              code: d.error.code,
              message: '',
              correlationId: d.error.correlationId,
              retryable: d.error.retryable,
            },
            status: null,
            source: 'client',
          }}
          onRetry={() => {
            commandsFor(runId)?.retryLoad();
          }}
        />
      </div>
    );
  }

  const isFinal = d.phase === 'final';
  const notLive =
    !isFinal &&
    connection !== null &&
    (connection.kind === 'reconnecting' || connection.kind === 'offline');
  const progressLabelId = `realtime-progress-${runId}`;

  return (
    <div>
      <h1 tabIndex={-1}>{t('realtime.title')}</h1>
      <dl>
        <dt>{t('realtime.title')}</dt>
        <dd>{d.status === null ? t('common.loading') : t(`realtime.status.${d.status}`)}</dd>
        {d.progressPercent !== null ? (
          <>
            <dt id={progressLabelId}>{t('realtime.progressLabel')}</dt>
            <dd>
              <progress
                max={100}
                value={d.progressPercent}
                aria-labelledby={progressLabelId}
                aria-valuetext={formatPercent(locale, d.progressPercent / 100)}
              />
            </dd>
          </>
        ) : null}
        {!isFinal ? (
          <>
            <dt>{t('realtime.connectionLabel')}</dt>
            <dd>
              <ConnectionIndicator runId={runId} connection={connection} />
            </dd>
          </>
        ) : null}
      </dl>
      {notLive ? <p>{t('realtime.lastKnownNotLive')}</p> : null}
      {d.stale && !isFinal ? <p>{t('realtime.staleNoUpdates')}</p> : null}
      {d.latestTelemetry !== null && d.phase === 'live' ? (
        <p>
          {t('realtime.telemetrySampled', {
            n: formatNumber(locale, d.latestTelemetry.vehicles.length),
          })}
        </p>
      ) : null}
      {d.warnings.length > 0 ? (
        <section>
          <h2>{t('realtime.warningsLabel')}</h2>
          <ul>
            {d.warnings.map((w) => (
              <li key={w.sequence}>{w.message}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {d.outcome?.kind === 'replayReady' ? (
        <section>
          <p>{t('realtime.replayHandoffVerified')}</p>
          <ReplayLink projectId={d.outcome.projectId} runId={runId} />
        </section>
      ) : null}
      {d.outcome?.kind === 'failed' ? (
        <OutcomeCopy
          kind="failed"
          failureCategory={d.outcome.failureCategory}
          correlationId={d.outcome.correlationId}
        />
      ) : null}
      {d.outcome?.kind === 'cancelled' ? <OutcomeCopy kind="cancelled" /> : null}
      <p>{t('realtime.simulationOutputNote')}</p>
    </div>
  );
}
