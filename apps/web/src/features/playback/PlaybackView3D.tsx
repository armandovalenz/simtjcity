// PlaybackView3D (task 29.1): the 3D view of the existing Playback_View, now reading the shared
// Replay_Session instead of creating the session, loader and clock itself. Everything visible still
// comes from `derivePlaybackView`; the live feed (Requirement 15) and the telemetry layer stay here,
// because only the 3D view binds them. The session lives ABOVE the `MapProvider` subtree, so
// "Reload 3D view" keeps chunks, clock and session (PB-9), and so does a 2D/3D switch (19.3).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import {
  buildSceneSummary,
  deriveEntryCamera,
  derivePlaybackView,
  effectiveRunStatus,
  emptyLiveFeed,
  groupVehicles,
  isTelemetryFresh,
  isTerminalStatus,
  liveDots,
  type LiveFeedState,
  type SceneSummaryCamera,
  type SceneSummaryScene,
  type VehicleGroups,
} from '@simtj/playback';
import {
  Banner,
  Button,
  buttonClass,
  claimSimulatedLabel,
  ErrorMessage,
  MapProvider,
  PageHeader,
  setDataModeLabel,
  useApiClient,
  useBusState,
  announce,
  useLogger,
  useT,
  type MessageKey,
} from '../../shared';
import { getEventBus } from '../../shared/events/use-bus';
import type { MlMap } from '../../shared/map/maplibre';
import { announceCamera } from './camera/announce-camera';
import type { CameraController } from './camera/camera-controller';
import { CameraKeyHelp, CAMERA_KEY_HELP_ID } from './camera/CameraKeyHelp';
import { runCameraKey } from './camera/camera-keys';
import { CameraPanel } from './camera/CameraPanel';
import { FocusPanel } from './camera/FocusPanel';
import { useReducedMotion } from './camera/use-reduced-motion';
import {
  PedestrianAutoOffNotice,
  PedestrianLabel,
  PedestrianNoteText,
} from './pedestrians/PedestrianLabel';
import { PedestrianToggle } from './pedestrians/PedestrianToggle';
import { ModelsLoadingNote } from './models/ModelsLoadingNote';
import type { ModelsState } from './layers/vehicle-layer';
import type { PedestrianModelsState } from './layers/pedestrian-layer';
import { usePedestrianSession } from './pedestrians/use-pedestrian-session';
import type { PlaybackKey } from './playback-key';
import { ContextLostPanel, WebGLFallback } from './fallback/WebGLFallback';
import { detectWebGL2 } from './fallback/detect-webgl';
import { buildPlaybackLog } from './logging';
import { useReplaySessionInternal } from './replay/ReplaySessionProvider';
import { SceneLayers } from './SceneLayers';
import { SceneModule } from './scene/SceneModule';
import { bindLiveFeed } from './session/live-feed-binding';
import { defaultView } from './session/route-run';
import { roadKey } from './session/roads';
import { exitSharedView } from './session/shared-view';
import { dispatchFailure } from './session/use-run-session';
import { useEdgeMetrics } from './session/use-edge-metrics';
import { useRoads } from './session/use-roads';
import { SceneSummary } from './summary/SceneSummary';
import { PlaybackControls } from './controls/PlaybackControls';

/** The 3D view. WebGL2 first (11.1); without it no Map_Provider is mounted (11.2). */
export function PlaybackView3D(): ReactElement {
  const webgl = useMemo(() => detectWebGL2(), []);
  const { projectId } = useReplaySessionInternal();
  if (!webgl) return <NoWebGL projectId={projectId} />;
  return <PlaybackScene3D />;
}

export function NoWebGL({ projectId }: { projectId: string }): ReactElement {
  useEffect(() => {
    setDataModeLabel('playback', 'NO_RUN');
    return () => {
      setDataModeLabel('playback', null);
    };
  }, []);
  return <WebGLFallback projectId={projectId} />;
}

function PlaybackScene3D(): ReactElement {
  const t = useT();
  const api = useApiClient();
  const logger = useLogger();
  const mapView = useBusState('map.view');
  const {
    projectId,
    role,
    deps,
    runId,
    correlationId,
    grants,
    session,
    dispatch,
    refetch,
    openReplay,
    loadDeps,
    run,
    durationSeconds,
    clock,
    loader,
    loaderVersion,
    waitingChunk,
    sampleInterval,
  } = useReplaySessionInternal();
  const accept = grants.replay && grants.viewLive;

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
  const showControls = clock !== null && vm.layers.has('vehicles');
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
  // The roads are also loaded for the camera bounds, the focus ranking and the pedestrian plan. A
  // failure of that optional load must not end the replay: those features just stay unavailable.
  const [congestionOn, setCongestionOn] = useState(false);
  const roadsRequired = useRef(false);
  const onRoadsFailure = useCallback(
    (failure: Parameters<typeof dispatchFailure>[2]) => {
      if (runId !== null && roadsRequired.current)
        dispatchFailure(loadDeps, runId, failure, dispatch);
    },
    [loadDeps, runId, dispatch],
  );
  roadsRequired.current = selected !== undefined || congestionOn;
  // Edge metrics (Requirement 5): validated once per results view; null keeps the toggle disabled.
  const edgeMetrics = useEdgeMetrics(session.results, run, deps.fetchFn, logger, correlationId);
  const roads = useRoads(
    run,
    selected !== undefined || (congestionOn && edgeMetrics !== null) || showControls,
    deps.fetchFn,
    correlationId,
    onRoadsFailure,
  );

  // --- Camera (16, 17) and ambient pedestrians (18) ---
  const motion = useReducedMotion(deps.matchMedia);
  const [camera, setCamera] = useState<CameraController | null>(null);
  const [seekSignal, setSeekSignal] = useState(0);
  const onSidewalksUnavailable = useCallback(
    (outcome: { httpStatus?: number }) => {
      logger.log(
        buildPlaybackLog('PLAYBACK_SIDEWALKS_UNAVAILABLE', {
          ...(runId === null ? {} : { runId }),
          correlationId,
          ...(outcome.httpStatus === undefined ? {} : { httpStatus: outcome.httpStatus }),
        }),
      );
    },
    [logger, runId, correlationId],
  );
  const sidewalksSource = useMemo(
    () =>
      run === null
        ? undefined
        : {
            api,
            fetchFn: deps.fetchFn,
            correlationId,
            projectId: run.projectId,
            networkRevisionId: run.networkRevisionId,
            onUnavailable: onSidewalksUnavailable,
          },
    [api, deps.fetchFn, correlationId, run, onSidewalksUnavailable],
  );
  const pedestrians = usePedestrianSession(runId, roads, sidewalksSource);
  const pedestriansMounted =
    vm.layers.has('vehicles') && pedestrians.on && pedestrians.plan !== null;
  const pedestriansOnSince = useRef<number | null>(null);
  useEffect(() => {
    pedestriansOnSince.current = pedestriansMounted ? deps.nowMs() : null;
  }, [pedestriansMounted, deps]);
  const onPedestriansAutoOff = useCallback(() => {
    const since = pedestriansOnSince.current;
    logger.log(
      buildPlaybackLog('PLAYBACK_PEDESTRIANS_AUTO_OFF', {
        ...(runId === null ? {} : { runId }),
        correlationId,
        count: pedestrians.plan?.count ?? 0,
        durationMs: since === null ? 0 : Math.max(0, Math.round(deps.nowMs() - since)),
      }),
    );
    pedestrians.autoOff();
    announce(t('playback.pedestrians.autoOff'));
  }, [logger, runId, correlationId, pedestrians, deps, t]);
  // --- 3D models (ADR-014; Requirements 24.11, 24.12, 25.11, 25.12) ---
  const [vehicleModels, setVehicleModels] = useState<ModelsState | null>(null);
  const [pedestrianModels, setPedestrianModels] = useState<PedestrianModelsState | null>(null);
  const onModelsDone = useCallback(
    (state: ModelsState | PedestrianModelsState) => {
      if (state.status === 'loading') return;
      const failed = Math.max(0, state.failed);
      logger.log(
        buildPlaybackLog(
          state.status === 'ready' && failed === 0
            ? 'PLAYBACK_MODELS_LOADED'
            : 'PLAYBACK_MODELS_UNAVAILABLE',
          {
            ...(runId === null ? {} : { runId }),
            correlationId,
            count: state.status === 'ready' && failed === 0 ? state.loaded : failed,
            durationMs: state.durationMs,
          },
        ),
      );
    },
    [logger, runId, correlationId],
  );
  const onVehicleModels = useCallback(
    (state: ModelsState) => {
      setVehicleModels(state);
      onModelsDone(state);
    },
    [onModelsDone],
  );
  const onPedestrianModels = useCallback(
    (state: PedestrianModelsState) => {
      setPedestrianModels(state);
      onModelsDone(state);
    },
    [onModelsDone],
  );
  useEffect(() => {
    if (!pedestriansMounted) setPedestrianModels(null);
  }, [pedestriansMounted]);
  const onCameraAnnounce = useCallback(
    (key: PlaybackKey, values?: Readonly<Record<string, string>>) => {
      announceCamera(
        {
          t,
          vehicleLabel: (groupKey) => t(`playback.vehicleType.${groupKey}` as MessageKey),
        },
        key,
        values,
      );
    },
    [t],
  );
  const cameraRef = useRef<CameraController | null>(null);
  cameraRef.current = camera;
  const onCanvasKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    runCameraKey(e, cameraRef.current);
  }, []);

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
  // SUMO scene facts for the summary (3d-sumo-scene 17.1), published by SceneModule.
  const [sceneFacts, setSceneFacts] = useState<SceneSummaryScene | null>(null);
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
      ambientCount: pedestriansMounted ? (pedestrians.plan?.count ?? 0) : null,
      ambientDogCount: pedestriansMounted ? (pedestrians.plan?.dogCount ?? 0) : null,
      camera: cameraSummary(camera),
      ...(sceneFacts === null ? {} : { scene: sceneFacts }),
    });
    // Refreshed by the 1 Hz tick (`nowTick`), not by every frame.
  }, [
    nowTick,
    vm.dataMode,
    selected,
    roads,
    terrainOn,
    sceneFacts,
    clock,
    durationSeconds,
    pedestriansMounted,
    pedestrians.plan,
    camera,
  ]);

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
        <div
          className="relative h-[60vh] w-full overflow-hidden rounded-lg border border-line bg-sunken"
          tabIndex={0}
          role="application"
          aria-label={t('playback.camera.sceneName')}
          aria-describedby={CAMERA_KEY_HELP_ID}
          onKeyDown={onCanvasKeyDown}
        >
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
              reducedMotion={motion.effective}
              onCamera={setCamera}
              onCameraAnnounce={onCameraAnnounce}
              seekSignal={seekSignal}
              pedestrianPlan={pedestriansMounted ? pedestrians.plan : null}
              onPedestriansAutoOff={onPedestriansAutoOff}
              onVehicleModels={onVehicleModels}
              onPedestrianModels={onPedestrianModels}
            />
            <SceneModule
              enabled={clock !== null && vm.layers.has('vehicles')}
              run={run}
              projectId={projectId}
              correlationId={correlationId}
              results={session.results}
              clock={clock}
              loader={loader}
              loaderVersion={loaderVersion}
              deps={deps}
              logger={logger}
              statsRef={statsRef}
              onSummary={setSceneFacts}
            />
          </MapProvider>
          <ModelsLoadingNote
            loading={vehicleModels?.status === 'loading' || pedestrianModels?.status === 'loading'}
          />
          {pedestriansMounted ? (
            <div style={{ position: 'absolute', bottom: 8, left: 8, zIndex: 2 }}>
              <PedestrianLabel />
              <PedestrianNoteText note={pedestrians.note} />
            </div>
          ) : null}
        </div>
      ) : null}
      {hasMap && showControls ? <CameraKeyHelp /> : null}
      {hasMap && showControls && camera !== null && run !== null ? (
        <>
          <CameraPanel controller={camera} motion={motion} />
          <FocusPanel
            controller={camera}
            runId={run.runId}
            networkRevisionId={run.networkRevisionId}
            every={deps.every}
          />
        </>
      ) : null}
      {showControls ? (
        <div>
          <PedestrianToggle
            on={pedestrians.on}
            available={pedestrians.available}
            onChange={pedestrians.setOn}
          />
          {pedestrians.autoOffShown && !pedestrians.on ? <PedestrianAutoOffNotice /> : null}
        </div>
      ) : null}
      {showControls ? (
        <PlaybackControls
          clock={clock}
          sampleIntervalSeconds={sampleInterval}
          waitingChunkIndex={waitingChunk}
          onSeek={() => {
            setSeekSignal((n) => n + 1);
          }}
        />
      ) : null}
      {vm.status === 'forbidden' ? null : (
        <SceneSummary model={summary} ambientNote={pedestriansMounted ? pedestrians.note : null} />
      )}
    </section>
  );
}

/** The Scene_Summary camera section (21.8), read from the controller at the 1 Hz summary refresh. */
function cameraSummary(camera: CameraController | null): SceneSummaryCamera {
  if (camera === null) return { mode: 'free' };
  const state = camera.state();
  if (state.mode === 'follow') {
    const info = camera.followInfo();
    return info === null
      ? { mode: 'follow' }
      : {
          mode: 'follow',
          followed: { key: info.vehicleKey, speedMps: info.speedMps, edgeName: null },
        };
  }
  if (state.mode === 'focus') {
    const target = camera.reason()?.target;
    return target === undefined
      ? { mode: 'focus' }
      : { mode: 'focus', focus: { kind: target.kind, id: target.id, edgeName: target.edgeName } };
  }
  return { mode: 'free' };
}
