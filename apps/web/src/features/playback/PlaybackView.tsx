// Playback_View (task 20.3): composes route-run, the run session, the Chunk_Loader, the clock, the
// Playback_Loop, the layers, the terrain controller, the controls and the Scene_Summary. Everything
// visible comes from `derivePlaybackView`. The session, loader and clock live ABOVE the
// `MapProvider` subtree, so "Reload 3D view" keeps chunks, clock and session (PB-9).
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Role } from '@simtj/contracts';
import {
  buildSceneSummary,
  createSimulationClock,
  deriveEntryCamera,
  derivePlaybackView,
  effectiveRunStatus,
  emptyLiveFeed,
  groupVehicles,
  isTelemetryFresh,
  isTerminalStatus,
  liveDots,
  type LiveFeedState,
  type SimulationClock,
  type VehicleGroups,
} from '@simtj/playback';
import {
  Banner,
  Button,
  buttonClass,
  claimSimulatedLabel,
  ErrorMessage,
  MapProvider,
  newCorrelationId,
  PageHeader,
  setDataModeLabel,
  useApiClient,
  useBusState,
  useLogger,
  useT,
} from '../../shared';
import { getEventBus } from '../../shared/events/use-bus';
import type { MlMap } from '../../shared/map/maplibre';
import { createChunkLoader, type ChunkLoader } from './chunks/chunk-loader';
import { PlaybackControls } from './controls/PlaybackControls';
import type { PlaybackDeps } from './deps';
import { ContextLostPanel, WebGLFallback } from './fallback/WebGLFallback';
import { detectWebGL2 } from './fallback/detect-webgl';
import { buildPlaybackLog } from './logging';
import { createRoleGate, grantsFor } from './role-gate';
import { SceneLayers } from './SceneLayers';
import { bindLiveFeed } from './session/live-feed-binding';
import { applyRouteRun, defaultView, resolveRunId } from './session/route-run';
import { roadKey } from './session/roads';
import { exitSharedView } from './session/shared-view';
import { dispatchFailure, useRunSession } from './session/use-run-session';
import { useEdgeMetrics } from './session/use-edge-metrics';
import { useRoads } from './session/use-roads';
import { SceneSummary } from './summary/SceneSummary';

export interface PlaybackViewProps {
  projectId: string;
  role: Role | null;
  deps: PlaybackDeps;
}

/** Entry: WebGL2 first (11.1); without it no Map_Provider is mounted (11.2). */
export default function PlaybackView(props: PlaybackViewProps): ReactElement {
  const webgl = useMemo(() => detectWebGL2(), []);
  if (!webgl) return <NoWebGL projectId={props.projectId} />;
  return <RoutedPlayback {...props} />;
}

function NoWebGL({ projectId }: { projectId: string }): ReactElement {
  useEffect(() => {
    setDataModeLabel('playback', 'NO_RUN');
    return () => {
      setDataModeLabel('playback', null);
    };
  }, []);
  return <WebGLFallback projectId={projectId} />;
}

/** Resolves the run (15.1, 15.2, PB-14); the inner view remounts when the run changes. */
function RoutedPlayback(props: PlaybackViewProps): ReactElement {
  const [search, setSearch] = useSearchParams();
  const mapView = useBusState('map.view');
  const resolved = resolveRunId(search, mapView);
  // A layout effect of this parent runs before the passive effect of the child that issues
  // `GET /runs/{runId}`, so `map.view.runId` is written before any request (15.1).
  useLayoutEffect(() => {
    applyRouteRun(resolved, getEventBus(), {
      replaceSearchRunId: (value) => {
        setSearch(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.set('runId', value);
            return next;
          },
          { replace: true },
        );
      },
    });
    // `resolved` is derived from these two primitives.
  }, [resolved.runId, resolved.source, setSearch]);
  return <PlaybackSessionView key={resolved.runId ?? 'none'} {...props} runId={resolved.runId} />;
}

interface SessionViewProps extends PlaybackViewProps {
  runId: string | null;
}

function PlaybackSessionView({ projectId, role, deps, runId }: SessionViewProps): ReactElement {
  const t = useT();
  const api = useApiClient();
  const logger = useLogger();
  const mapView = useBusState('map.view');
  const correlationId = useMemo(() => newCorrelationId(), []);
  const gate = useMemo(() => createRoleGate(role), [role]);
  const grants = useMemo(() => grantsFor(gate), [gate]);
  const accept = grants.replay && grants.viewLive;

  const {
    session,
    dispatch,
    refetch,
    openReplay,
    deps: loadDeps,
  } = useRunSession(runId, correlationId, grants.replay);
  const run = session.run;
  const replayable =
    run !== null && run.status === 'SUCCEEDED' && run.resultManifestS3Key !== undefined;

  // The clock lives above the map subtree: a context reload keeps the playhead (PB-9).
  const durationSeconds = run?.durationSeconds ?? 0;
  const clock = useMemo<SimulationClock | null>(
    () => (replayable ? createSimulationClock({ durationSeconds }) : null),
    [replayable, durationSeconds],
  );

  // --- Chunk_Loader: opened only for a replayable run, disposed on any stop (8, 9.1, PB-15) ---
  const [loader, setLoader] = useState<ChunkLoader | null>(null);
  const [loaderVersion, setLoaderVersion] = useState(0);
  const [waitingChunk, setWaitingChunk] = useState<number | null>(null);
  const [sampleInterval, setSampleInterval] = useState(1);
  const wantsReplay = session.replay === 'loading' || session.replay === 'ready';
  useEffect(() => {
    if (!wantsReplay || run === null || clock === null) return undefined;
    const worker = deps.createWorker();
    const l = createChunkLoader({
      api,
      fetchFn: deps.fetchFn,
      worker,
      logger,
      nowMs: deps.nowMs,
      run,
      correlationId,
      clock,
    });
    let alive = true;
    setLoader(l);
    const off = l.onChange(() => {
      if (!alive) return;
      setLoaderVersion((v) => v + 1);
      setWaitingChunk(l.status().waitingChunkIndex);
      const interval = l.sampleIntervalSeconds();
      if (interval !== null) {
        clock.setSampleInterval(interval);
        setSampleInterval(interval);
      }
      const failure = l.failure();
      if (failure !== null) dispatchFailure(loadDeps, run.runId, failure, dispatch);
    });
    void l.open().then((result) => {
      if (!alive) return;
      if (result.ok) {
        dispatch({ type: 'resultsLoaded', view: result.view });
        l.ensure(clock.snapshot().timeSeconds);
      } else {
        dispatchFailure(loadDeps, run.runId, result.failure, dispatch);
      }
    });
    const ensureNow = (): void => {
      l.ensure(clock.snapshot().timeSeconds);
    };
    const stopTick = deps.every(ensureNow, 500);
    const offClock = clock.subscribe(ensureNow);
    return () => {
      alive = false;
      stopTick();
      offClock();
      off();
      l.dispose();
      worker.terminate();
      clock.pause();
      setLoader(null);
      setWaitingChunk(null);
    };
    // The loader is tied to the run and the clock, not to the identity of `run`.
  }, [wantsReplay, run?.runId, clock]);

  // --- Live feed (15): the bus is read, never written; no transport of its own ---
  const [live, setLive] = useState<LiveFeedState>(() => emptyLiveFeed(runId));
  const [nowTick, setNowTick] = useState(() => deps.nowMs());
  const fetchedStatus = run?.status ?? null;
  const statusRef = useRef(fetchedStatus);
  statusRef.current = fetchedStatus;
  useEffect(
    () =>
      deps.every(() => {
        setNowTick(deps.nowMs());
      }, 1000),
    [deps],
  );
  useEffect(() => {
    if (!accept || runId === null) return undefined;
    return bindLiveFeed(
      getEventBus(),
      () => ({ activeRunId: runId, viewLive: grants.viewLive, fetchedStatus: statusRef.current }),
      setLive,
      deps.nowMs,
    );
  }, [accept, runId, grants.viewLive, deps]);

  const liveStatus = accept ? live.liveStatus : null;
  const effective = effectiveRunStatus(fetchedStatus, liveStatus);
  const replayReady = accept && live.replayReadyReceived;
  // replayReady: remember it, then repeat GET /runs/{runId} so the Run shows SUCCEEDED (15.7).
  useEffect(() => {
    if (!replayReady) return;
    dispatch({ type: 'replayReady' });
    void refetch();
  }, [replayReady, dispatch, refetch]);
  // A live FAILED or CANCELLED takes its copy from one authoritative GET (9.2, 9.3).
  const refetchedTerminal = useRef(false);
  useEffect(() => {
    if (
      !refetchedTerminal.current &&
      (effective === 'FAILED' || effective === 'CANCELLED') &&
      fetchedStatus !== null &&
      !isTerminalStatus(fetchedStatus)
    ) {
      refetchedTerminal.current = true;
      void refetch();
    }
  }, [effective, fetchedStatus, refetch]);

  // --- View model ---
  const [buildings, setBuildings] = useState<boolean | null>(null);
  const runView =
    session.runView.kind === 'run' && effective !== null && effective !== session.runView.status
      ? { ...session.runView, status: effective }
      : session.runView;
  const telemetryFresh = accept && isTelemetryFresh(live.lastSampleAtMs, nowTick);
  const vm = derivePlaybackView({
    roleKnown: role !== null,
    grants,
    run: runView,
    replay: session.replay,
    telemetryFresh,
    replayReadyReceived: replayReady || session.replayReadyReceived,
    buildingsAvailable: buildings === true,
  });
  const dots = useMemo(
    () => liveDots(live, { activeRunId: runId, viewLive: grants.viewLive, fetchedStatus }, nowTick),
    [live, runId, grants.viewLive, fetchedStatus, nowTick],
  );

  // --- Labels (7): exactly one data mode; SIMULATED claimed while a run view is shown ---
  useEffect(() => {
    setDataModeLabel('playback', vm.dataMode);
  }, [vm.dataMode]);
  useEffect(
    () => () => {
      setDataModeLabel('playback', null);
    },
    [],
  );
  const showsRun = session.runView.kind === 'run';
  useEffect(() => {
    if (!showsRun) return undefined;
    return claimSimulatedLabel('playback');
  }, [showsRun]);

  // --- Errors from layers reach the Feature_Boundary through the next render (11.4) ---
  const [layerError, setLayerError] = useState<{ error: unknown } | null>(null);
  const onLayerError = useCallback(
    (error: unknown) => {
      logger.log(
        buildPlaybackLog('PLAYBACK_RENDER_ERROR', {
          ...(runId === null ? {} : { runId }),
          correlationId,
        }),
      );
      setLayerError((previous) => previous ?? { error });
    },
    [logger, runId, correlationId],
  );
  if (layerError !== null) throw layerError.error;

  // --- Roads for the highlight, names and the 1.7 check ---
  const selected = mapView?.selectedFeature;
  const onRoadsFailure = useCallback(
    (failure: Parameters<typeof dispatchFailure>[2]) => {
      if (runId !== null) dispatchFailure(loadDeps, runId, failure, dispatch);
    },
    [loadDeps, runId, dispatch],
  );
  // Edge metrics (Requirement 5): validated once per results view; null keeps the toggle disabled.
  const edgeMetrics = useEdgeMetrics(session.results, run, deps.fetchFn, logger, correlationId);
  const [congestionOn, setCongestionOn] = useState(false);
  const roads = useRoads(
    run,
    selected !== undefined || (congestionOn && edgeMetrics !== null),
    deps.fetchFn,
    correlationId,
    onRoadsFailure,
  );

  // --- Map handle, shared-view exit (1.5) and "Reload 3D view" (PB-9) ---
  const mapRef = useRef<MlMap | null>(null);
  const writeExit = useCallback(() => {
    const map = mapRef.current;
    if (map === null) return;
    try {
      exitSharedView(getEventBus(), map);
    } catch {
      // The map may already be gone; the last written view stays.
    }
  }, []);
  // This cleanup belongs to the parent of MapProvider, so React runs it before the map is removed.
  useEffect(() => writeExit, [writeExit]);
  const [mapKey, setMapKey] = useState(0);
  const onContextLost = useCallback(() => {
    logger.log(
      buildPlaybackLog('PLAYBACK_CONTEXT_LOST', {
        ...(runId === null ? {} : { runId }),
        correlationId,
      }),
    );
    dispatch({ type: 'contextLost' });
  }, [logger, runId, correlationId, dispatch]);

  // --- Summary (1 Hz) ---
  const statsRef = useRef<{ groups: VehicleGroups; total: number }>({
    groups: groupVehicles([]),
    total: 0,
  });
  const [terrainOn, setTerrainOn] = useState(false);
  const [shownLimit, setShownLimit] = useState<number | null>(null);
  const summary = useMemo(() => {
    const feature =
      selected === undefined ? undefined : roads?.byKey.get(roadKey(selected.kind, selected.id));
    return buildSceneSummary({
      groups: statsRef.current.groups,
      totalCount: Math.max(statsRef.current.total, 0),
      timeSeconds: clock?.snapshot().timeSeconds ?? 0,
      durationSeconds,
      mode: vm.dataMode,
      selected:
        selected === undefined
          ? null
          : {
              kind: selected.kind,
              id: selected.id,
              name: feature?.name ?? null,
              metrics: 'unavailable',
            },
      terrainOn,
    });
    // Refreshed by the 1 Hz tick (`nowTick`), not by every frame.
  }, [nowTick, vm.dataMode, selected, roads, terrainOn, clock, durationSeconds]);

  const entry = useMemo(() => {
    const camera = deriveEntryCamera(mapView ?? defaultView());
    return {
      center: [camera.center[0], camera.center[1]] as [number, number],
      zoom: camera.zoom,
      bearing: camera.bearing,
      pitch: camera.pitch,
    };
    // The entry camera is read at mount and again on "Reload 3D view" only.
  }, [mapKey]);
  const origin = entry.center;

  const reference = (id: string): ReactElement => (
    <p className="m-0 mt-1 font-mono text-xs text-muted">
      {t('errors.reference', { correlationId: id })}
    </p>
  );
  const failureText = (): ReactElement => {
    const inv = session.invalid;
    if (inv === null) return <Banner tone="danger">{t('playback.invalid')}</Banner>;
    const key =
      inv.category === 'PLAYBACK_CHECKSUM_MISMATCH'
        ? 'playback.verificationFailed'
        : inv.category === 'PLAYBACK_CHUNK_FETCH_FAILED'
          ? 'playback.fetchFailed'
          : 'playback.invalid';
    return (
      <Banner tone="danger">
        <p className="m-0">{t(key)}</p>
        {reference(inv.correlationId)}
        {inv.category === 'PLAYBACK_CHUNK_FETCH_FAILED' ? (
          <Button
            className="mt-2"
            onClick={() => {
              loader?.retry();
              dispatch({ type: 'openReplay' });
            }}
          >
            {t('common.tryAgain')}
          </Button>
        ) : null}
      </Banner>
    );
  };

  const status = (): ReactElement | null => {
    switch (vm.status) {
      case 'forbidden':
        return (
          <Banner tone="danger">
            <p className="m-0">{t('errors.FORBIDDEN')}</p>
            {reference(correlationId)}
          </Banner>
        );
      case 'error':
        return session.error === null ? (
          <Banner tone="danger">{t('errors.unknown')}</Banner>
        ) : (
          <ErrorMessage error={session.error} />
        );
      case 'invalid':
        return failureText();
      case 'failed':
        return (
          <Banner tone="danger" role="status">
            <p className="m-0 font-medium">{t('playback.runFailed')}</p>
            {run?.failure === undefined ? null : (
              <p className="m-0 mt-1">{t(`playback.failure.${run.failure.category}`)}</p>
            )}
            {reference(run?.correlationId ?? correlationId)}
          </Banner>
        );
      case 'cancelled':
        return <Banner>{t('playback.runCancelled')}</Banner>;
      case 'inProgressLive':
        return (
          <Banner>
            <p className="m-0">{t('playback.inProgressLive')}</p>
            {vm.liveNotice === 'waitingForLiveSamples' ? (
              <p className="m-0 mt-1">{t('playback.waitingForLiveSamples')}</p>
            ) : null}
          </Banner>
        );
      case 'inProgressNoLive':
        return <Banner>{t('playback.inProgressNoLive')}</Banner>;
      case 'loading':
        return <Banner>{t('playback.loading')}</Banner>;
      case 'noRun':
        return <Banner>{t('labels.noRun')}</Banner>;
      case null:
        return null;
    }
  };

  const editorPath = `/projects/${projectId}/editor`;
  const hasMap = vm.status !== 'forbidden';
  const showControls = clock !== null && vm.layers.has('vehicles');
  const reduced = shownLimit !== null && shownLimit < statsRef.current.total;

  return (
    <section aria-labelledby="pb-title" className="flex flex-col gap-3 px-6 py-4">
      <PageHeader title={<span id="pb-title">{t('playback.viewTitle')}</span>} />
      <div className="empty:hidden">{status()}</div>
      {vm.offerOpenReplay ? (
        <Button
          variant="primary"
          className="self-start"
          onClick={() => {
            void openReplay();
          }}
        >
          {t('playback.openReplay')}
        </Button>
      ) : null}
      {buildings === false ? (
        <p className="m-0 text-sm text-muted">{t('playback.noBuildings')}</p>
      ) : null}
      {reduced ? (
        <p role="status" className="m-0 text-sm text-muted">
          {t('playback.showingReduced', {
            n: String(shownLimit),
            m: String(statsRef.current.total),
          })}
        </p>
      ) : null}
      <nav className="flex flex-wrap gap-2 empty:hidden">
        {vm.links.has('open2d') ? (
          <Link to={editorPath} className={buttonClass('secondary')}>
            {t('playback.open2d')}
          </Link>
        ) : null}
        {vm.links.has('runSimulation') ? (
          <Link to={editorPath} className={buttonClass('secondary')}>
            {t('playback.runSimulation')}
          </Link>
        ) : null}
        {vm.links.has('editIn2d') ? (
          <Link to={editorPath} className={buttonClass('secondary')}>
            {t('playback.editIn2d')}
          </Link>
        ) : null}
      </nav>
      {session.contextLost ? (
        <ContextLostPanel
          projectId={projectId}
          onReload={() => {
            writeExit();
            dispatch({ type: 'contextReloaded' });
            setMapKey((k) => k + 1);
          }}
        />
      ) : null}
      {hasMap ? (
        <div className="relative h-[60vh] w-full overflow-hidden rounded-lg border border-line bg-sunken">
          <MapProvider key={mapKey} initialView={entry}>
            <SceneLayers
              vm={vm}
              clock={clock}
              loader={loader}
              loaderVersion={loaderVersion}
              dots={dots}
              selected={selected}
              roads={roads}
              origin={origin}
              edgeMetrics={edgeMetrics}
              congestionOn={congestionOn}
              onCongestionChange={setCongestionOn}
              deps={deps}
              logger={logger}
              runId={runId}
              correlationId={correlationId}
              sampleIntervalSeconds={sampleInterval}
              waitingChunkIndex={waitingChunk}
              onMap={(m) => {
                mapRef.current = m;
              }}
              onBuildingsAvailable={setBuildings}
              onTerrainChange={setTerrainOn}
              onFrameStats={(s) => {
                statsRef.current = { groups: s.groups, total: s.totalCount };
              }}
              onShownLimit={setShownLimit}
              onLayerError={onLayerError}
              onContextLost={onContextLost}
            />
          </MapProvider>
        </div>
      ) : null}
      {showControls ? (
        <PlaybackControls
          clock={clock}
          sampleIntervalSeconds={sampleInterval}
          waitingChunkIndex={waitingChunk}
        />
      ) : null}
      {vm.status === 'forbidden' ? null : <SceneSummary model={summary} />}
    </section>
  );
}
