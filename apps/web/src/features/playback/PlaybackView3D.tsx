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
  IconButton,
  cx,
  claimSimulatedLabel,
  ErrorMessage,
  MapProvider,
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
import type { CameraController, SelectionNotice } from './camera/camera-controller';
import { CAMERA_KEY_HELP_ID } from './camera/CameraKeyHelp';
import { cameraKeyToAction } from './camera/camera-keymap';
import { runCameraKey } from './camera/camera-keys';
import { CameraPanel } from './camera/CameraPanel';
import { FocusButton, FocusCard } from './camera/FocusPanel';
import { useReducedMotion } from './camera/use-reduced-motion';
import {
  PedestrianAutoOffNotice,
  PedestrianLabel,
  PedestrianNoteText,
} from './pedestrians/PedestrianLabel';
import { PedestrianToggle } from './pedestrians/PedestrianToggle';
import { PlaybackLoadingGate } from './loading/PlaybackLoadingGate';
import { SceneHaze } from './terrain/SceneHaze';
import type { ChunkProgress } from './chunks/chunk-loader';
import { useCongestionOn } from './layers/congestion-default';
import type { ModelsState } from './layers/vehicle-layer';
import type { PedestrianModelsState } from './layers/pedestrian-layer';
import { usePedestrianSession } from './pedestrians/use-pedestrian-session';
import type { PlaybackKey } from './playback-key';
import { editorHref } from './editor-link';
import { ContextLostPanel, WebGLFallback } from './fallback/WebGLFallback';
import { detectWebGL2 } from './fallback/detect-webgl';
import { buildPlaybackLog } from './logging';
import { useReplaySessionInternal } from './replay/ReplaySessionProvider';
import { useOpenReplayAutoplay } from './replay/use-open-replay-autoplay';
import { SceneLayers } from './SceneLayers';
import { SceneModule } from './scene/SceneModule';
import type { SignalRef } from './scene/geometry-protocol';
import { HEAD_LAYER_IDS } from './scene/scene-layers';
import { useClearSelectionOnUnmount } from './selection/use-clear-on-unmount';
import { SelectionBinding } from './selection/SelectionBinding';
import { SelectionInfoCard } from './selection/SelectionInfoCard';
import { SelectionPanel } from './selection/SelectionPanel';
import { DEFAULT_SWITCHES, type SceneSwitches } from './scene/SceneControls';
import {
  helperRunOf,
  toHelperLayers,
  useReplayHelperContext,
} from './helper/replay-helper-context';
import { bindLiveFeed } from './session/live-feed-binding';
import { defaultView } from './session/route-run';
import { buildRoadGuardIndex } from './session/road-guard-index';
import { roadKey } from './session/roads';
import { exitSharedView, setSelectedEdge } from './session/shared-view';
import { dispatchFailure } from './session/use-run-session';
import { useEdgeMetrics } from './session/use-edge-metrics';
import { useRoads } from './session/use-roads';
import { SceneSummary } from './summary/SceneSummary';
import { PlaybackControls } from './controls/PlaybackControls';
import { cameraKeyNotice, type CameraNotice } from './ui/camera-feedback';
import { MAP_CARD } from './ui/classes';
import { FloatingPanel } from './ui/FloatingPanel';
import { useOverlayT } from './ui/overlay-catalog';
import { createCardAnchorHost } from './ui/card-anchor-host';
import { selectionNoticeEffect } from './ui/selection-notices';
import { SelectionCard } from './ui/SelectionCard';
import { ShortcutsCard } from './ui/ShortcutsCard';
import { SnackbarHost, useSnackbars } from './ui/Snackbar';
import { StatusChips } from './ui/StatusChips';
import type { TrafficLoading } from './ui/scene-status';
import { TrafficLoadingCard } from './ui/TrafficLoadingCard';
import { VehicleDataIndicator } from './ui/VehicleDataIndicator';
import { useFullscreen } from './ui/use-fullscreen';

/** The 3D view. WebGL2 first (11.1); without it no Map_Provider is mounted (11.2). */
export function PlaybackView3D(): ReactElement {
  const webgl = useMemo(() => detectWebGL2(), []);
  const { projectId, run } = useReplaySessionInternal();
  if (!webgl) return <NoWebGL projectId={projectId} editorHref={editorHref(projectId, run)} />;
  return <PlaybackScene3D />;
}

export function NoWebGL({
  projectId,
  editorHref: href,
}: {
  projectId: string;
  editorHref?: string;
}): ReactElement {
  useEffect(() => {
    setDataModeLabel('playback', 'NO_RUN');
    return () => {
      setDataModeLabel('playback', null);
    };
  }, []);
  return (
    <WebGLFallback projectId={projectId} {...(href === undefined ? {} : { editorHref: href })} />
  );
}

function PlaybackScene3D(): ReactElement {
  const t = useT();
  const ot = useOverlayT();
  const snackbars = useSnackbars();
  const showSnack = snackbars.show;
  const frameRef = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen(frameRef);
  // Elements of the floating panels that the map-side components portal into (null until mounted).
  const [controlsSlot, setControlsSlot] = useState<HTMLElement | null>(null);
  const [switchesSlot, setSwitchesSlot] = useState<HTMLElement | null>(null);
  const [legendSlot, setLegendSlot] = useState<HTMLElement | null>(null);
  const [noticesSlot, setNoticesSlot] = useState<HTMLElement | null>(null);
  // Top-right corner where the docked selection card goes (beside the status chips, never over them).
  const [dockSlot, setDockSlot] = useState<HTMLElement | null>(null);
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
    selection,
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
  const roadsRequired = useRef(false);
  const onRoadsFailure = useCallback(
    (failure: Parameters<typeof dispatchFailure>[2]) => {
      if (runId !== null && roadsRequired.current)
        dispatchFailure(loadDeps, runId, failure, dispatch);
    },
    [loadDeps, runId, dispatch],
  );
  // Edge metrics (Requirement 5): validated once per results view; null keeps the toggle disabled.
  const edgeMetrics = useEdgeMetrics(session.results, run, deps.fetchFn, logger, correlationId);
  // On by default whenever the run has edge metrics; the user can turn it off for the session.
  const [congestionOn, setCongestionChoice, congestionChoice] = useCongestionOn(edgeMetrics);
  // A roads failure ends the replay only when the user asked for it; the default-on overlay just stays off.
  // The Road_Guard (Requirement 30) needs the roads for every replay: without them no vehicle is
  // drawn, so a failed load ends the replay visibly.
  roadsRequired.current = selected !== undefined || congestionChoice === true || showControls;
  const roads = useRoads(
    run,
    selected !== undefined || congestionOn || showControls,
    deps.fetchFn,
    correlationId,
    onRoadsFailure,
  );
  // Road_Guard index: built once per roads document. Until it exists no vehicle is drawn, and a
  // build that fails ends the replay visibly, never an unguarded one (30.10).
  const guardBuild = useMemo(() => (roads === null ? null : buildRoadGuardIndex(roads)), [roads]);
  const roadIndex = guardBuild?.ok === true ? guardBuild.index : null;
  const guardBuildFailed = guardBuild?.ok === false;
  useEffect(() => {
    if (guardBuildFailed && runId !== null) {
      dispatchFailure(
        loadDeps,
        runId,
        { kind: 'replay', category: 'PLAYBACK_CHUNK_FETCH_FAILED', correlationId },
        dispatch,
      );
    }
  }, [guardBuildFailed, runId, loadDeps, dispatch, correlationId]);

  // --- Camera (16, 17) and ambient pedestrians (18) ---
  const motion = useReducedMotion(deps.matchMedia);
  const reducedMotionRef = useRef(motion.effective);
  reducedMotionRef.current = motion.effective;
  const [camera, setCamera] = useState<CameraController | null>(null);
  const [seekSignal, setSeekSignal] = useState(0);
  const [sceneSwitches, setSceneSwitches] = useState<SceneSwitches>(DEFAULT_SWITCHES);
  const helperRefresh = useRef<() => void>(() => undefined);
  // Selection of signals, intersections and road segments (3D and 2D share the store). The signals
  // come from the network geometry SceneModule loads; the vehicle probe from the camera mount.
  const [signals, setSignals] = useState<readonly SignalRef[]>([]);
  const vehicleProbe = useRef<((point: { x: number; y: number }) => boolean) | null>(null);
  const onVehicleProbe = useCallback(
    (probe: ((point: { x: number; y: number }) => boolean) | null) => {
      vehicleProbe.current = probe;
    },
    [],
  );
  useClearSelectionOnUnmount(selection);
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
  const cameraNotice = useCallback(
    (notice: CameraNotice) => {
      showSnack(
        notice === 'noVehicle'
          ? { kind: 'warning', text: ot('ui.snack.noVehicle') }
          : { kind: 'warning', text: t('playback.focus.noEdgeMetrics') },
      );
    },
    [showSnack, ot, t],
  );

  // --- Loading_Overlay (Requirement 26): real bytes of the chunk the playhead needs, and the gate ---
  const [chunkBytes, setChunkBytes] = useState<ChunkProgress | null>(null);
  // Whether the Loading_Overlay is up; the vehicle data pill stays hidden while it is (29.1).
  const [loadingOverlayVisible, setLoadingOverlayVisible] = useState(false);
  // What the centered "Loading simulated traffic…" card says, decided by the vehicle data chip.
  const [traffic, setTraffic] = useState<TrafficLoading>('none');
  // Set only on a change: an unchanged report must not re-render the view.
  const onTrafficLoading = useCallback((next: TrafficLoading) => {
    setTraffic((prev) => (prev === next ? prev : next));
  }, []);
  useEffect(() => {
    if (loader === null) {
      setChunkBytes(null);
      return undefined;
    }
    return loader.onProgress(() => {
      setChunkBytes(loader.progress());
    });
  }, [loader]);
  useEffect(() => {
    if (loader !== null) setChunkBytes(loader.progress());
  }, [loader, loaderVersion]);
  const chunkReady =
    loader !== null &&
    session.replay === 'ready' &&
    waitingChunk === null &&
    loader.status().requiredReady;
  const gateBlocked =
    vm.status === 'forbidden' ||
    vm.status === 'error' ||
    vm.status === 'invalid' ||
    vm.status === 'failed' ||
    vm.status === 'cancelled';
  // "Open replay" starts playback once the chunk is decoded (7.5, 15.7); never on page load.
  const armOpenReplayAutoplay = useOpenReplayAutoplay({
    clock,
    chunkReady,
    failed: gateBlocked || session.replay === 'invalid',
    systemReducedMotion: motion.system,
  });
  // Only a replay is gated: LIVE has no vehicle models, only telemetry dots (26.1).
  const replayActive =
    !gateBlocked &&
    !vm.layers.has('telemetry') &&
    (session.replay === 'loading' || (session.replay === 'ready' && vm.layers.has('vehicles')));
  const peopleInput = useMemo(
    () =>
      pedestriansMounted && pedestrians.plan !== null && pedestrians.plan.count > 0
        ? { files: pedestrians.plan.people, withDog: pedestrians.plan.dogCount > 0 }
        : null,
    [pedestriansMounted, pedestrians.plan],
  );
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const onCameraAnnounce = useCallback(
    (key: PlaybackKey, values?: Readonly<Record<string, string>>) => {
      const vehicleLabel = (groupKey: string): string =>
        t(`playback.vehicleType.${groupKey}` as MessageKey);
      announceCamera({ t, vehicleLabel }, key, values);
      // A follow started, switched or stopped: tell the Helper once the controller has settled.
      if (key.includes('camera.follow')) {
        queueMicrotask(() => {
          helperRefresh.current();
        });
      }
      // The Live_Region already said it once: the snackbar shows the same fact without a second
      // announcement (`silent`).
      switch (key) {
        case 'playback.announce.camera.reset':
          showSnack({ kind: 'info', text: ot('ui.snack.viewReset'), silent: true });
          break;
        case 'playback.announce.camera.followStarted':
          showSnack({
            kind: 'info',
            text: ot(
              values?.['switched'] === 'true' ? 'ui.snack.followSwitched' : 'ui.snack.following',
              {
                vehicle: vehicleLabel(values?.['vehicleKey'] ?? '__generic'),
                id: values?.['vehicleId'] ?? '',
              },
            ),
            silent: true,
          });
          break;
        case 'playback.announce.camera.followStopped':
          showSnack({ kind: 'info', text: ot('ui.snack.followStopped'), silent: true });
          break;
        case 'playback.announce.camera.focused':
          showSnack({ kind: 'info', text: ot('ui.snack.focused'), silent: true });
          break;
        case 'playback.announce.camera.targetLost':
          showSnack({ kind: 'warning', text: t(key), silent: true });
          break;
        default:
          break;
      }
    },
    [t, ot, showSnack],
  );
  const cameraRef = useRef<CameraController | null>(null);
  cameraRef.current = camera;
  // The AI Helper's view of this page (DC-52). Registered from state that changes on user actions,
  // never from the render loop; the sim time is republished about once a second while playing.
  helperRefresh.current = useReplayHelperContext({
    run: helperRunOf(run),
    clock,
    view: '3D',
    mode: vm.dataMode === 'LIVE' ? 'LIVE' : 'REPLAY',
    layers: toHelperLayers({
      sceneEnabled: clock !== null && vm.layers.has('vehicles'),
      ...sceneSwitches,
      congestion: congestionOn,
      pedestrians: pedestriansMounted,
    }),
    readFollowedVehicleId: () => {
      const state = cameraRef.current?.state();
      return state?.mode === 'follow' ? state.vehicleId : null;
    },
    selection,
  });
  // Selection facts that are not camera announcements (27.14). Camera announcements keep their one
  // path above (Live_Region plus a silent snackbar); these show a snackbar, or only speak.
  const onSelectionNotice = useCallback(
    (n: SelectionNotice) => {
      const effect = selectionNoticeEffect(n, {
        t: (key) => t(key),
        ot: (key, params) => ot(key, params),
      });
      if (effect.announce !== undefined) announce(effect.announce);
      if (effect.snack !== undefined) {
        showSnack({
          kind: 'info',
          text: effect.snack.text,
          ...(effect.snack.resume
            ? {
                action: {
                  label: t('playback.focus.resumeFollow'),
                  onAction: () => {
                    cameraRef.current?.resumeFollow();
                  },
                },
              }
            : {}),
        });
      }
    },
    [t, ot, showSnack],
  );
  const onCanvasKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      const notice = cameraKeyNotice(cameraKeyToAction(e), cameraRef.current);
      if (notice !== null) cameraNotice(notice);
      runCameraKey(e, cameraRef.current);
    },
    [cameraNotice],
  );
  // --- Map handle, shared-view exit (1.5) and "Reload 3D view" (PB-9) ---
  const mapRef = useRef<MlMap | null>(null);
  const [mapHandle, setMapHandle] = useState<MlMap | null>(null);
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'failed' | null>(null);
  const anchorHost = useMemo(
    () =>
      mapHandle === null
        ? null
        : createCardAnchorHost(mapHandle, deps.nowMs, () => reducedMotionRef.current),
    [mapHandle, deps],
  );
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

  // A chunk or trajectory failure also reaches the user as an error snackbar, next to the inline
  // Banner (which stays: the failure blocks the replay). A fetch failure can be retried.
  const invalidCategory = session.invalid?.category ?? null;
  const invalidKey = session.invalid?.correlationId ?? null;
  useEffect(() => {
    if (invalidCategory === null) return;
    const retryable = invalidCategory === 'PLAYBACK_CHUNK_FETCH_FAILED';
    showSnack({
      kind: 'error',
      critical: !retryable,
      // The banner above carries the specific cause; this is the short, non-blocking version.
      text: ot('ui.snack.loadFailed'),
      ...(retryable
        ? {
            action: {
              label: t('common.retry'),
              onAction: () => {
                loader?.retry();
                dispatch({ type: 'openReplay' });
              },
            },
          }
        : {}),
    });
    // One snackbar per failure (its correlation id), not per render.
  }, [invalidCategory, invalidKey]);
  // --- Summary (1 Hz) ---
  const statsRef = useRef<{ groups: VehicleGroups; total: number; hidden: number }>({
    groups: groupVehicles([]),
    total: 0,
    hidden: 0,
  });
  const [terrainOn, setTerrainOn] = useState(false);
  // The Road_Guard counts of the last frame, for the status chip.
  const readFrameCounts = useCallback(
    () => ({ total: statsRef.current.total, hidden: statsRef.current.hidden }),
    [],
  );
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
      hiddenByRoadGuard: roadIndex === null ? null : statsRef.current.hidden,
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
    roadIndex,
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

  const editorPath = editorHref(projectId, run);
  const hasMap = vm.status !== 'forbidden';
  const reduced = shownLimit !== null && shownLimit < statsRef.current.total;
  const selectedRoad =
    selected === undefined
      ? null
      : {
          kind: selected.kind,
          id: selected.id,
          name: roads?.byKey.get(roadKey(selected.kind, selected.id))?.name ?? null,
        };
  const fullscreenLabel = ot(
    fullscreen.active ? 'ui.player.fullscreenExit' : 'ui.player.fullscreenEnter',
  );
  return (
    <section aria-labelledby="pb-title" className="flex h-full min-h-0 flex-col gap-2 px-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h1 className="m-0 text-xl break-words">
          <span id="pb-title">{t('playback.viewTitle')}</span>
        </h1>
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
      </div>
      <div className="empty:hidden">{status()}</div>
      {vm.offerOpenReplay ? (
        <Button
          variant="primary"
          className="self-start"
          onClick={() => {
            armOpenReplayAutoplay();
            void openReplay();
          }}
        >
          {t('playback.openReplay')}
        </Button>
      ) : null}
      {vm.layers.has('vehicles') && roadIndex === null && !guardBuildFailed ? (
        <p role="status" className="m-0 text-sm text-muted">
          {t('playback.roadGuardLoading')}
        </p>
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
      {session.contextLost ? (
        <ContextLostPanel
          projectId={projectId}
          editorHref={editorPath}
          onReload={() => {
            writeExit();
            dispatch({ type: 'contextReloaded' });
            setMapKey((k) => k + 1);
          }}
        />
      ) : null}
      {hasMap ? (
        <div
          ref={frameRef}
          role="region"
          aria-label={ot('ui.frame.label')}
          aria-busy={
            replayActive &&
            (!chunkReady || vehicleModels === null || vehicleModels.status === 'loading')
          }
          data-testid="playback-frame"
          data-card-frame=""
          data-fullscreen={fullscreen.active}
          className="relative min-h-[240px] min-w-0 flex-1 overflow-hidden rounded-lg border border-line bg-sunken"
        >
          {/* The dock comes first so the chip row (its `peer` sibling) can keep clear of it. */}
          <div
            ref={setDockSlot}
            data-testid="selection-dock"
            data-card-avoid="top"
            className="peer pointer-events-none absolute top-3 right-3 z-50 flex max-w-[min(18rem,45%)] justify-end empty:hidden"
          />
          <StatusChips
            mode={vm.dataMode}
            simulated={showsRun}
            congestionOn={congestionOn}
            className="peer-[:not(:empty)]:pe-[min(19rem,50%)]"
          >
            <VehicleDataIndicator
              loader={loader}
              loaderVersion={loaderVersion}
              chunkCount={session.results?.manifest.trajectoryKeys.length ?? 0}
              clock={clock}
              active={replayActive}
              map={mapHandle}
              mapLoading={mapStatus === 'loading'}
              guardLoading={vm.layers.has('vehicles') && roadIndex === null && !guardBuildFailed}
              frame={readFrameCounts}
              overlayVisible={loadingOverlayVisible}
              onTrafficLoading={onTrafficLoading}
            />
          </StatusChips>
          <FloatingPanel
            side="left"
            title={ot('ui.analysis.title')}
            icon="layers"
            storageKey="simtj.playback.panel.analysis"
            testId="panel-analysis"
          >
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-xs font-medium text-muted">{ot('ui.section.map')}</h3>
              <div ref={setControlsSlot} />
            </div>
            <div ref={setSwitchesSlot} className="empty:hidden" />
            {showControls ? (
              <div className="flex flex-col gap-1">
                <PedestrianToggle
                  on={pedestrians.on}
                  available={pedestrians.available}
                  onChange={pedestrians.setOn}
                />
                {pedestrians.autoOffShown && !pedestrians.on ? <PedestrianAutoOffNotice /> : null}
              </div>
            ) : null}
            <div ref={setLegendSlot} className="empty:hidden" />
            {showControls ? <SelectionPanel controller={selection} /> : null}
            {showControls && camera !== null ? (
              <div className="flex flex-col gap-2">
                <h3 className="m-0 text-xs font-medium text-muted">{ot('ui.section.activity')}</h3>
                <FocusButton controller={camera} every={deps.every} />
              </div>
            ) : null}
            <details className="rounded-md border border-line bg-surface/60">
              <summary className="cursor-pointer px-2 py-1.5 text-sm font-medium">
                {t('playback.sceneSummary.title')}
              </summary>
              <div className="px-2 pb-2">
                <SceneSummary
                  hideTitle
                  embedded
                  model={summary}
                  ambientNote={pedestriansMounted ? pedestrians.note : null}
                />
              </div>
            </details>
          </FloatingPanel>
          <div
            ref={mapContainerRef}
            tabIndex={0}
            role="application"
            aria-label={t('playback.camera.sceneName')}
            aria-describedby={CAMERA_KEY_HELP_ID}
            onKeyDown={onCanvasKeyDown}
            className="absolute inset-0 focus-visible:-outline-offset-2"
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
                roadIndex={roadIndex}
                origin={origin}
                edgeMetrics={edgeMetrics}
                congestionOn={congestionOn}
                onCongestionChange={setCongestionChoice}
                deps={deps}
                logger={logger}
                runId={runId}
                correlationId={correlationId}
                sampleIntervalSeconds={sampleInterval}
                waitingChunkIndex={waitingChunk}
                onMapStatus={setMapStatus}
                onMap={(m) => {
                  mapRef.current = m;
                  setMapHandle(m);
                }}
                onBuildingsAvailable={setBuildings}
                buildingsOn={sceneSwitches.buildings}
                bridgesOn={sceneSwitches.bridges}
                onTerrainChange={setTerrainOn}
                onFrameStats={(s) => {
                  statsRef.current = {
                    groups: s.groups,
                    total: s.totalCount,
                    hidden: s.hiddenByRoadGuard,
                  };
                }}
                onShownLimit={setShownLimit}
                onLayerError={onLayerError}
                onContextLost={onContextLost}
                reducedMotion={motion.effective}
                onCamera={setCamera}
                onCameraAnnounce={onCameraAnnounce}
                onSelectionNotice={onSelectionNotice}
                seekSignal={seekSignal}
                pedestrianPlan={pedestriansMounted ? pedestrians.plan : null}
                onPedestriansAutoOff={onPedestriansAutoOff}
                onVehicleProbe={onVehicleProbe}
                onVehicleModels={onVehicleModels}
                onPedestrianModels={onPedestrianModels}
                controlsSlot={controlsSlot}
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
                onSwitchesChange={setSceneSwitches}
                buildingsAvailable={buildings !== false}
                onSignals={setSignals}
                slots={{ switches: switchesSlot, legend: legendSlot, notices: noticesSlot }}
              />
              {showControls ? (
                <SelectionBinding
                  controller={selection}
                  roads={roads}
                  signals={signals}
                  headLayerIds={Object.values(HEAD_LAYER_IDS)}
                  vehicleAt={vehicleProbe}
                  keyTarget={mapContainerRef}
                  raf={deps.raf}
                  caf={deps.caf}
                  nowMs={deps.nowMs}
                />
              ) : null}
            </MapProvider>
            <SceneHaze map={mapHandle} />
          </div>
          {showControls ? (
            <FloatingPanel
              side="right"
              title={t('playback.camera.group')}
              icon="camera"
              storageKey="simtj.playback.panel.camera"
              testId="panel-camera"
            >
              {camera !== null && run !== null ? (
                <CameraPanel controller={camera} motion={motion} onNotice={cameraNotice} />
              ) : null}
              <ShortcutsCard />
            </FloatingPanel>
          ) : null}
          <div
            data-testid="map-notices"
            // Bounded above the player bar (like the floating panels): a long card scrolls inside.
            className="pointer-events-none absolute top-12 bottom-28 left-1/2 z-10 flex w-80 max-w-[40%] -translate-x-1/2 flex-col gap-2"
          >
            <div
              ref={setNoticesSlot}
              className="pointer-events-auto flex flex-col gap-2 empty:hidden"
            />
            {camera !== null && run !== null && showControls ? (
              <FocusCard
                controller={camera}
                runId={run.runId}
                networkRevisionId={run.networkRevisionId}
              />
            ) : null}
            {camera !== null && showControls ? (
              <SelectionCard
                controller={camera}
                road={selectedRoad}
                edgeMetrics={edgeMetrics}
                onClearRoad={() => {
                  setSelectedEdge(getEventBus(), null);
                }}
                onNotice={cameraNotice}
                anchorHost={anchorHost}
                onVehicleClosed={() => {
                  mapContainerRef.current?.focus();
                }}
              />
            ) : null}
            {showControls ? (
              <SelectionInfoCard
                controller={selection}
                edgeMetrics={edgeMetrics}
                dockSlot={dockSlot}
                onClosed={() => {
                  mapContainerRef.current?.focus();
                }}
              />
            ) : null}
            {pedestriansMounted ? (
              <div className={cx(MAP_CARD, 'pointer-events-auto px-3 py-2 text-sm')}>
                <PedestrianLabel />
                <PedestrianNoteText note={pedestrians.note} />
              </div>
            ) : null}
          </div>
          {showControls ? (
            <PlaybackControls
              variant="overlay"
              clock={clock}
              sampleIntervalSeconds={sampleInterval}
              waitingChunkIndex={waitingChunk}
              onSeek={() => {
                setSeekSignal((n) => n + 1);
              }}
              onSpeedChange={(speed) => {
                showSnack({
                  kind: 'success',
                  text: ot('ui.snack.speed', { speed: String(speed) }),
                  silent: true,
                });
              }}
              trailing={
                fullscreen.supported ? (
                  <IconButton
                    icon={fullscreen.active ? 'minimize' : 'maximize'}
                    label={fullscreenLabel}
                    side="top"
                    variant="secondary"
                    data-testid="fullscreen-toggle"
                    onClick={() => {
                      void fullscreen.toggle().then((ok) => {
                        if (!ok)
                          showSnack({ kind: 'warning', text: ot('ui.snack.fullscreenFailed') });
                      });
                    }}
                  />
                ) : undefined
              }
            />
          ) : null}
          <TrafficLoadingCard
            state={traffic}
            progress={chunkBytes}
            reducedMotion={motion.effective}
          />
          <PlaybackLoadingGate
            runId={runId}
            replayActive={replayActive}
            loaderStarted={loader !== null}
            chunkReady={chunkReady}
            chunkBytes={chunkBytes}
            vehicleModels={vehicleModels}
            people={peopleInput}
            pedestrianModels={pedestrianModels}
            reducedMotion={motion.effective}
            clock={clock}
            restoreFocus={() => {
              mapContainerRef.current?.focus();
            }}
            onVisibleChange={setLoadingOverlayVisible}
            onModelsFailed={(text) => {
              showSnack({ kind: 'warning', text, silent: true });
            }}
          />
          <SnackbarHost api={snackbars} reducedMotion={motion.effective} />
        </div>
      ) : null}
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
