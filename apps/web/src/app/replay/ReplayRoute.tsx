// Replay page at `/projects/:projectId/playback?runId=…&view=2d|3d` (also `/replay`; the benchmark
// opens it). One Replay_Session wraps the page, so a 2D/3D switch keeps the loaded chunks, clock,
// speed, Repeat and selection (19.3): the switch only changes which view renders inside the session.
// `view=2d` draws the editor's `SumoNetworkView` with the playback `Replay2DLayer` as its child; the
// controls, legend, disclosure, status chip and switch render OUTSIDE it, because the map wrapper is `role="img"`.
// Features may not import each other, so both are reached through `loadReplayParts` (X-12).
import { ID_PATTERNS } from '@simtj/contracts';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ErrorMessage } from '../../shared/errors/ErrorMessage';
import { useBusState } from '../../shared/events/use-bus';
import { useT } from '../../shared/i18n/i18n';
import { Icon } from '../../shared/icons/Icon';
import { InProgressIcon } from '../../shared/icons/InProgressIcon';
import { Banner } from '../../shared/ui';
import { isInProgress } from '../runs/project-runs-model';
import { ReplayRunPicker } from '../runs/ReplayRunPicker';
import { loadReplayParts } from '../features/registry';
import type { ReplayParts } from '../features/replay-parts';
import { livePath, runsPath } from '../paths';
import { useLiveRunTarget, type LiveRunTargetState } from '../live/use-live-run-target';

export type ReplayViewMode = '2d' | '3d';
/** `?view=` is `2d` or `3d`; anything else, or nothing, is `3d`. */
export function parseViewMode(value: string | null): ReplayViewMode {
  return value === '2d' ? '2d' : '3d';
}

export function ReplayRoute(): ReactElement {
  const t = useT();
  const { projectId = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const mapView = useBusState('map.view');
  const fromSearch = search.get('runId');
  const fromView = mapView?.runId;
  const runId =
    fromSearch !== null && ID_PATTERNS.run.test(fromSearch)
      ? fromSearch
      : fromView !== undefined && ID_PATTERNS.run.test(fromView)
        ? fromView
        : null;
  const requested = parseViewMode(search.get('view'));
  const onChange = useCallback(
    (mode: ReplayViewMode) => {
      setSearch((previous) => {
        const next = new URLSearchParams(previous);
        next.set('view', mode);
        return next;
      });
    },
    [setSearch],
  );
  const [parts, setParts] = useState<ReplayParts | 'failed' | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadReplayParts().then(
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
  if (parts === 'failed') {
    return (
      <div className="p-4">
        <Banner tone="danger">{t('projects.liveMapUnavailable')}</Banner>
      </div>
    );
  }
  if (parts === null) {
    return (
      <p role="status" className="m-0 p-4 text-sm text-muted">
        {t('projects.liveLoadingMap')}
      </p>
    );
  }
  const common = { parts, projectId, runId, requested, onChange };
  return (
    <parts.ReplaySessionProvider projectId={projectId} runId={runId}>
      {runId === null ? (
        <ReplayLayout {...common} target={null} reload={noop} />
      ) : (
        <ResolvedLayout {...common} runId={runId} />
      )}
    </parts.ReplaySessionProvider>
  );
}

const noop = (): void => undefined;

interface LayoutProps {
  readonly parts: ReplayParts;
  readonly projectId: string;
  readonly runId: string | null;
  readonly requested: ReplayViewMode;
  readonly onChange: (mode: ReplayViewMode) => void;
}

/** Resolves `areaId` and `networkRevisionId` as the live page does (`use-live-run-target`). */
function ResolvedLayout(props: LayoutProps & { readonly runId: string }): ReactElement {
  const { state, reload } = useLiveRunTarget(props.projectId, props.runId);
  return <ReplayLayout {...props} target={state} reload={reload} />;
}

function ReplayLayout(
  props: LayoutProps & { readonly target: LiveRunTargetState | null; readonly reload: () => void },
): ReactElement {
  const { parts, projectId, runId, requested, onChange, target, reload } = props;
  const t = useT();
  const session = parts.useReplaySession();
  const succeeded = target?.kind === 'ready' && target.target.status === 'SUCCEEDED';
  // 2D needs a succeeded run. A run known not to have succeeded stays on 3D whatever `?view=` says;
  // while the run is still being read, 2D is held back instead of flashing the 3D scene.
  const inProgress = target?.kind === 'ready' && isInProgress(target.target.status);
  const notSucceeded = target === null || (target.kind === 'ready' && !succeeded);
  const mode: ReplayViewMode = requested === '2d' && !notSucceeded ? '2d' : '3d';
  const Switch = parts.ViewModeSwitch;
  const Controls = parts.ReplayControls;
  const Legend = parts.ReplayLegend;
  const Disclosure = parts.ReplayDisclosure;
  const StatusChip = parts.ReplayStatusChip;
  const Net = parts.SumoNetworkView;
  const Layer = parts.Replay2DLayer;
  const View3D = parts.PlaybackView3D;
  let map: ReactElement;
  if (target === null) {
    // No run selected: list the project's running and succeeded runs instead of an empty scene.
    map = <ReplayRunPicker projectId={projectId} />;
  } else if (mode === '2d' && target.kind !== 'ready') {
    map =
      target.kind === 'error' ? (
        <ErrorMessage error={target.error} onRetry={reload} />
      ) : (
        <p role="status" className="m-0 text-sm text-muted">
          {t('projects.liveLoadingRun')}
        </p>
      );
  } else if (mode === '2d' && target.kind === 'ready') {
    map = (
      <Net
        projectId={projectId}
        areaId={target.target.areaId}
        networkRevisionId={target.target.networkRevisionId}
      >
        <Layer />
      </Net>
    );
  } else {
    map = <View3D />;
  }
  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 p-4"
      data-testid="replay-page"
      data-view={mode}
    >
      <div className="flex flex-wrap items-start gap-4">
        <Switch
          mode={mode}
          replayable={session.replayable}
          disabledReason={notSucceeded ? 'notSucceeded' : 'none'}
          onChange={onChange}
        />
        {mode === '2d' ? (
          <>
            <Disclosure />
            <StatusChip />
          </>
        ) : null}
        <nav aria-label={t('projects.runsNavLabel')} className="flex flex-wrap items-center gap-4">
          {runId === null ? null : (
            <Link
              to={livePath(projectId, runId)}
              className="inline-flex items-center gap-1 text-sm"
            >
              {inProgress ? <InProgressIcon /> : <Icon name="activity" />}
              {t('projects.runsRunProgress')}
            </Link>
          )}
          <Link to={runsPath(projectId)} className="inline-flex items-center gap-1 text-sm">
            <Icon name="list" />
            {t('projects.runsAllRuns')}
          </Link>
        </nav>
      </div>
      <div className="min-h-[240px] min-w-0 flex-1" data-testid="replay-map">
        {map}
      </div>
      {mode === '2d' ? (
        <>
          <Controls />
          <Legend />
        </>
      ) : null}
    </div>
  );
}
