// Replay_Session (task 29.1, design "Replay_Session"). What `PlaybackView` used to create per mount,
// extracted without behavior change: the run gate (`GET /runs/{runId}`), the session reducer, the
// Chunk_Loader and its worker, the Simulation_Clock, the Role_Gate result and the coarse view
// model. `ReplaySessionProvider` creates it once per run and disposes it when the run changes or the
// provider unmounts, so switching between the 2D and 3D views re-mounts layers and the rAF loop only:
// never the loader (19.3), and a lost 3D context never touches it (19.10).
//
// It is a hook rather than a plain factory because the run gate, the reducer and the API client are
// React-bound; the state machine itself (`playbackSessionReducer`) stays pure.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Role } from '@simtj/contracts';
import {
  createSimulationClock,
  derivePlaybackView,
  type PlaybackViewModel,
  type SimulationClock,
} from '@simtj/playback';
import { newCorrelationId, useApiClient, useLogger } from '../../../shared';
import { createChunkLoader, type ChunkLoader } from '../chunks/chunk-loader';
import type { Run } from '../chunks/types';
import type { PlaybackDeps } from '../deps';
import type { ReplayStats } from '../layers2d/vehicle-layer-2d';
import {
  createSelectionController,
  type SelectionController,
} from '../selection/selection-controller';
import type { RoleGrants } from '@simtj/playback';
import { createRoleGate, grantsFor } from '../role-gate';
import type { PlaybackSession, SessionAction } from '../session/playback-session';
import { dispatchFailure, useRunSession, type LoadRunDeps } from '../session/use-run-session';

/** What the shell and the 2D parts read (coarse state only; time lives in the clock). */
export interface ReplaySessionView {
  status: 'idle' | 'loading' | 'ready' | 'blocked' | 'error';
  /** `derivePlaybackView` over the run and the replay state, the same function the 3D view uses. */
  vm: PlaybackViewModel;
  run: {
    projectId: string;
    scenarioId: string;
    scenarioVersionId: string;
    networkRevisionId: string;
  } | null;
  /** The vm allows replay vehicles: a SUCCEEDED run with a valid, verified result manifest. */
  replayable: boolean;
  errorCorrelationId: string | null;
}

/** Everything the views need; internal to the feature. */
export interface ReplaySession {
  projectId: string;
  runId: string | null;
  role: Role | null;
  deps: PlaybackDeps;
  correlationId: string;
  grants: RoleGrants;
  session: PlaybackSession;
  dispatch: (a: SessionAction) => void;
  refetch: () => Promise<Run | null>;
  openReplay: () => Promise<void>;
  loadDeps: LoadRunDeps;
  run: Run | null;
  /** `SUCCEEDED` with a manifest key: the only run a replay may open (9.1). */
  runReplayable: boolean;
  durationSeconds: number;
  clock: SimulationClock | null;
  loader: ChunkLoader | null;
  loaderVersion: number;
  waitingChunk: number | null;
  sampleInterval: number;
  vm: PlaybackViewModel;
  view: ReplaySessionView;
  /**
   * Where the mounted Vehicle_Layer_2D publishes its latest stats for the legend (17.10 to 17.12).
   * Set by `Replay2DLayer`, read by `ReplayLegend` at 1 Hz; never part of React state.
   */
  statsSource: RefObject<(() => ReplayStats) | null>;
  /** The selected road segments, intersections and traffic signals; shared by the 3D and 2D views. */
  selection: SelectionController;
}

export interface ReplaySessionInput {
  projectId: string;
  runId: string | null;
  role: Role | null;
  deps: PlaybackDeps;
}

export function useReplaySessionController(input: ReplaySessionInput): ReplaySession {
  const { projectId, runId, role, deps } = input;
  const api = useApiClient();
  const logger = useLogger();
  const correlationId = useMemo(() => newCorrelationId(), []);
  const statsSource = useRef<(() => ReplayStats) | null>(null);
  const selection = useMemo(() => createSelectionController(), []);
  const gate = useMemo(() => createRoleGate(role), [role]);
  const grants = useMemo(() => grantsFor(gate), [gate]);

  const {
    session,
    dispatch,
    refetch,
    openReplay,
    deps: loadDeps,
  } = useRunSession(runId, correlationId, grants.replay);
  const run = session.run;
  const runReplayable =
    run !== null && run.status === 'SUCCEEDED' && run.resultManifestS3Key !== undefined;

  // The clock lives above the map subtree: a context reload and a view switch keep the playhead
  // (PB-9, 19.3). A new run gets a new clock, so Repeat starts off for it (18.10).
  const durationSeconds = run?.durationSeconds ?? 0;
  const clock = useMemo<SimulationClock | null>(
    () => (runReplayable ? createSimulationClock({ durationSeconds }) : null),
    [runReplayable, durationSeconds, run?.runId],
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

  // The coarse view model: no live feed (the 2D view never binds one, 16.1); the 3D view overlays
  // its own live inputs on the same function.
  const vm = derivePlaybackView({
    roleKnown: role !== null,
    grants,
    run: session.runView,
    replay: session.replay,
    telemetryFresh: false,
    replayReadyReceived: session.replayReadyReceived,
    buildingsAvailable: false,
  });
  const replayable = runReplayable && vm.layers.has('vehicles');

  const view = useMemo<ReplaySessionView>(() => {
    const failure = session.invalid?.correlationId ?? session.error?.envelope.correlationId ?? null;
    let status: ReplaySessionView['status'];
    if (vm.status === 'error' || vm.status === 'invalid' || vm.status === 'forbidden')
      status = 'error';
    else if (run === null) status = vm.status === 'loading' ? 'loading' : 'idle';
    else if (waitingChunk !== null) status = 'blocked';
    else if (replayable && loader !== null && session.replay === 'ready') status = 'ready';
    else if (session.replay === 'loading' || vm.status === 'loading') status = 'loading';
    else status = replayable ? 'ready' : 'idle';
    return {
      status,
      vm,
      run:
        run === null
          ? null
          : {
              projectId: run.projectId,
              scenarioId: run.scenarioId,
              scenarioVersionId: run.scenarioVersionId,
              networkRevisionId: run.networkRevisionId,
            },
      replayable,
      errorCorrelationId: status === 'error' ? failure : null,
    };
  }, [vm, run, replayable, waitingChunk, loader, session.replay, session.invalid, session.error]);

  return {
    projectId,
    runId,
    role,
    deps,
    correlationId,
    grants,
    session,
    dispatch,
    refetch,
    openReplay,
    loadDeps,
    run,
    runReplayable,
    durationSeconds,
    clock,
    loader,
    loaderVersion,
    waitingChunk,
    sampleInterval,
    vm,
    view,
    statsSource,
    selection,
  };
}
