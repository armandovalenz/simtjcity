// Live run page at `/projects/:projectId/runs/:runId/live`. The 2D network (editor feature) is the
// main area; the Run_Status_Panel (realtime feature, which also starts the realtime controller and
// holds the "Open replay" link) is the side panel. Features may not import each other, so this
// page composes them. Nothing here is invented: the badge, vehicle count and simulated time come
// from `useLiveVehiclePoints` and the run, and the demand is always labeled synthetic.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage } from '../../shared/errors/ErrorMessage';
import { useBusState } from '../../shared/events/use-bus';
import { useT } from '../../shared/i18n/i18n';
import { Icon } from '../../shared/icons/Icon';
import { InProgressIcon } from '../../shared/icons/InProgressIcon';
import { Banner, cx } from '../../shared/ui';
import { FeatureRoute } from '../features/FeatureRoute';
import type { LiveParts } from '../features/live-parts';
import { loadLiveParts } from '../features/registry';
import { runsPath } from '../paths';
import {
  BADGE_KEY,
  SUMMARY_INTERVAL_MS,
  badgeKind,
  formatSimSeconds,
  type BadgeKind,
} from './live-badge-model';
import { useLiveRunTarget, type LiveRunTarget } from './use-live-run-target';

const BADGE_TONE: Readonly<Record<BadgeKind, string>> = {
  live: 'border-primary bg-primary-container text-on-primary-container',
  ended: 'border-line bg-sunken text-on-surface',
  failed: 'border-danger-text bg-danger-container text-on-danger-container',
  cancelled: 'border-line bg-sunken text-on-surface',
  notLive: 'border-line bg-sunken text-on-surface',
};

export function LiveRunPage(): ReactElement {
  const t = useT();
  const { projectId = '', runId = '' } = useParams();
  const { state, reload } = useLiveRunTarget(projectId, runId);
  const [parts, setParts] = useState<LiveParts | 'failed' | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadLiveParts().then(
      (loaded) => {
        if (!cancelled) setParts(loaded);
      },
      () => {
        if (!cancelled) setParts('failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <section
        aria-label={t('projects.liveMapLabel')}
        className="flex min-h-[420px] min-w-0 flex-1 flex-col gap-3 p-4"
      >
        <nav aria-label={t('projects.runsNavLabel')}>
          <Link to={runsPath(projectId)} className="inline-flex items-center gap-1 text-sm">
            <Icon name="list" />
            {t('projects.runsAllRuns')}
          </Link>
        </nav>
        {state.kind === 'loading' ? (
          <p role="status" className="m-0 text-sm text-muted">
            {t('projects.liveLoadingRun')}
          </p>
        ) : null}
        {state.kind === 'error' ? <ErrorMessage error={state.error} onRetry={reload} /> : null}
        {state.kind === 'ready' ? (
          parts === 'failed' ? (
            <Banner tone="danger">{t('projects.liveMapUnavailable')}</Banner>
          ) : parts === null ? (
            <p role="status" className="m-0 text-sm text-muted">
              {t('projects.liveLoadingMap')}
            </p>
          ) : (
            <LiveBody parts={parts} projectId={projectId} runId={runId} target={state.target} />
          )
        ) : null}
      </section>
      <aside
        aria-label={t('projects.liveStatusPanelLabel')}
        className="min-h-0 w-full shrink-0 overflow-auto border-t border-line bg-raised lg:w-96 lg:border-l lg:border-t-0"
      >
        <FeatureRoute feature="realtime" />
      </aside>
    </div>
  );
}

function LiveBody(props: {
  readonly parts: LiveParts;
  readonly projectId: string;
  readonly runId: string;
  readonly target: LiveRunTarget;
}): ReactElement {
  const { parts, projectId, runId, target } = props;
  const t = useT();
  const live = parts.useLiveVehiclePoints(projectId, runId);
  // The controller's status is newer than the one read at open, so it wins once it arrives.
  const snapshot = useBusState('realtime.runState');
  const status =
    snapshot !== null && snapshot.runId === runId && snapshot.displayedState.status !== null
      ? snapshot.displayedState.status
      : target.status;
  const kind = badgeKind(live.isLive, status);
  const sampleTime = live.lastSampleSimTime;
  const waiting = sampleTime === null;
  const simTime = sampleTime === null ? null : formatSimSeconds(sampleTime);
  const summary =
    simTime === null
      ? null
      : t('projects.liveSummary', { count: String(live.vehicleCount), time: simTime });
  const spoken = useThrottled(summary, SUMMARY_INTERVAL_MS);
  const View = parts.SumoNetworkView;
  const liveTiming =
    live.sampleReceivedAtMs !== null && live.sampleIntervalMs !== null
      ? { sampleReceivedAtMs: live.sampleReceivedAtMs, sampleIntervalMs: live.sampleIntervalMs }
      : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3" data-testid="live-badge-bar">
        {/* The label changes only when the state does, so polite announcements stay rare. */}
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-label={t('projects.liveBadgeLabel')}
          data-testid="live-badge"
          data-kind={kind}
          className={cx(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold',
            BADGE_TONE[kind],
          )}
        >
          {kind === 'live' ? <InProgressIcon size={14} /> : null}
          {t(BADGE_KEY[kind])}
        </span>
        {waiting ? (
          <span className="text-sm text-muted" data-testid="live-waiting">
            {t('projects.liveWaiting')}
          </span>
        ) : (
          <>
            <span className="text-sm" data-testid="live-vehicles">
              {t('projects.liveVehicles', { count: String(live.vehicleCount) })}
            </span>
            <span className="font-mono text-sm" data-testid="live-sim-time">
              {t('projects.liveSimTime', { time: simTime ?? '' })}
            </span>
          </>
        )}
        {/* Throttled summary for screen readers; the visible counters above are not live. */}
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
          data-testid="live-summary"
        >
          {spoken}
        </span>
      </div>
      <p className="m-0 text-xs text-muted" data-testid="live-synthetic-note">
        {t('projects.liveSyntheticNote')}
      </p>
      <div className="min-h-0 flex-1">
        <View
          projectId={projectId}
          areaId={target.areaId}
          networkRevisionId={target.networkRevisionId}
          livePoints={live.points}
          {...(liveTiming === undefined ? {} : { liveTiming })}
        />
      </div>
    </>
  );
}

/** Passes `value` on at most once per `intervalMs`; the latest value is delivered after the gap. */
function useThrottled<T>(value: T, intervalMs: number): T {
  const [shown, setShown] = useState(value);
  const last = useRef<number | null>(null);
  useEffect(() => {
    const now = Date.now();
    if (last.current === null || now - last.current >= intervalMs) {
      last.current = now;
      setShown(value);
      return;
    }
    const timer = setTimeout(
      () => {
        last.current = Date.now();
        setShown(value);
      },
      intervalMs - (now - last.current),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [value, intervalMs]);
  return shown;
}
