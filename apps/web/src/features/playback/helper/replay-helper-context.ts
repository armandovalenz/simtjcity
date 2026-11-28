// What the AI Helper learns about the replay page (DC-52): the run, its scenario, and the playback
// state. Pure derivation plus one hook. The hook registers a content-stable value: the simulation
// time changes at most about once a second while playing, and at once on pause, seek, step and
// speed changes. It never runs from a render loop (the Three.js layer and the rAF chain stay out).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HELPER_PLAYBACK_LAYERS,
  SumoIdSchema,
  type HelperPlaybackContext,
  type HelperPlaybackLayer,
  type HelperPlaybackView,
} from '@simtj/contracts';
import type { SimulationClock } from '@simtj/playback';
import { useHelperContext, type HelperContextValue } from '../../../shared';

/** How often the simulation time is re-published while the clock plays. */
export const HELPER_SIM_TIME_INTERVAL_MS = 1000;

/** Fields the shell adds to `HelperContextValue` in DC-52; typed here so it compiles either way. */
export type ReplayHelperValue = HelperContextValue & {
  runId?: string | undefined;
  playback?: HelperPlaybackContext | undefined;
};

export interface LayerState {
  /** Whether the ground scene (lanes, arrows, signals) is mounted at all. */
  sceneEnabled: boolean;
  lanes: boolean;
  arrows: boolean;
  signals: boolean;
  congestion: boolean;
  pedestrians: boolean;
}

/** The enabled layers as DC-52 ids, in the contract's order, without duplicates. */
export function toHelperLayers(state: LayerState): HelperPlaybackLayer[] {
  const on: Readonly<Record<HelperPlaybackLayer, boolean>> = {
    congestion: state.congestion,
    lanes: state.sceneEnabled && state.lanes,
    arrows: state.sceneEnabled && state.arrows,
    signals: state.sceneEnabled && state.signals,
    pedestrians: state.pedestrians,
  };
  return HELPER_PLAYBACK_LAYERS.filter((id) => on[id]);
}

/** A vehicle id is registered only if it is a valid SUMO id (the contract rejects anything else). */
export function validFollowedId(id: string | null | undefined): string | undefined {
  if (id === null || id === undefined) return undefined;
  return SumoIdSchema.safeParse(id).success ? id : undefined;
}

export interface ClockSample {
  simTimeSeconds: number;
  playbackRate: number;
  paused: boolean;
}

export function sampleClock(clock: SimulationClock): ClockSample {
  const s = clock.snapshot();
  return {
    simTimeSeconds: Math.floor(s.timeSeconds),
    playbackRate: s.speed,
    paused: !s.playIntent,
  };
}

export interface ReplayHelperInput {
  run: {
    scenarioId: string;
    scenarioVersionId: string;
    networkRevisionId: string;
    runId: string;
    durationSeconds: number;
  } | null;
  /** `null` while there is no clock (no replayable run): only the ids are registered. */
  sample: ClockSample | null;
  view: HelperPlaybackView;
  mode: 'REPLAY' | 'LIVE';
  layers: readonly HelperPlaybackLayer[];
  followedVehicleId?: string | undefined;
}

/** The registration for the replay page. `{}` while no run is loaded. */
export function buildReplayHelperValue(input: ReplayHelperInput): ReplayHelperValue {
  const { run } = input;
  if (run === null) return {};
  const value: ReplayHelperValue = {
    networkRevisionId: run.networkRevisionId,
    runId: run.runId,
    // A scenario version is registered only together with its scenario.
    scenarioId: run.scenarioId,
    scenarioVersionId: run.scenarioId === '' ? undefined : run.scenarioVersionId,
  };
  if (input.sample === null) return value;
  const playback: HelperPlaybackContext = {
    mode: input.mode,
    view: input.view,
    simTimeSeconds: Math.min(input.sample.simTimeSeconds, run.durationSeconds),
    durationSeconds: run.durationSeconds,
    playbackRate: input.sample.playbackRate,
    paused: input.sample.paused,
    layers: [...input.layers],
    ...(input.followedVehicleId === undefined
      ? {}
      : { followedVehicleId: input.followedVehicleId }),
  };
  return { ...value, playback };
}

const sameSample = (a: ClockSample, b: ClockSample): boolean =>
  a.simTimeSeconds === b.simTimeSeconds &&
  a.playbackRate === b.playbackRate &&
  a.paused === b.paused;

export interface UseReplayHelperContextInput {
  run: ReplayHelperInput['run'];
  clock: SimulationClock | null;
  view: HelperPlaybackView;
  mode: 'REPLAY' | 'LIVE';
  layers: readonly HelperPlaybackLayer[];
  /** Read at each publish, never subscribed to: the camera is not React state. */
  readFollowedVehicleId?: () => string | null | undefined;
}

/**
 * Registers the replay context with the shell. Returns `refresh`, which publishes the current
 * clock and follow state at once (call it when the followed vehicle changes while paused).
 */
export function useReplayHelperContext(input: UseReplayHelperContextInput): () => void {
  const { run, clock, view, mode, layers, readFollowedVehicleId } = input;
  const [sample, setSample] = useState<ClockSample | null>(() =>
    clock === null ? null : sampleClock(clock),
  );
  const [followed, setFollowed] = useState<string | undefined>(undefined);
  const readFollowed = useRef(readFollowedVehicleId);
  readFollowed.current = readFollowedVehicleId;

  const publish = useCallback(() => {
    if (clock === null) {
      setSample(null);
      setFollowed(undefined);
      return;
    }
    const next = sampleClock(clock);
    setSample((prev) => (prev !== null && sameSample(prev, next) ? prev : next));
    setFollowed(validFollowedId(readFollowed.current?.()));
  }, [clock]);

  // Immediate on play, pause, seek, step, speed and block changes: the clock does not notify per
  // frame. While it plays, a timer republishes the time about once a second.
  useEffect(() => {
    publish();
    if (clock === null) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const syncTimer = (): void => {
      const playing = clock.snapshot().isPlaying;
      if (playing && timer === null) timer = setInterval(publish, HELPER_SIM_TIME_INTERVAL_MS);
      if (!playing && timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const off = clock.subscribe(() => {
      publish();
      syncTimer();
    });
    syncTimer();
    return () => {
      off();
      if (timer !== null) clearInterval(timer);
    };
  }, [clock, publish]);

  const layersKey = layers.join(',');
  const runKey = run === null ? null : `${run.runId}|${String(run.durationSeconds)}`;
  const value = useMemo(
    () =>
      buildReplayHelperValue({
        run,
        sample,
        view,
        mode,
        layers: layersKey === '' ? [] : (layersKey.split(',') as HelperPlaybackLayer[]),
        followedVehicleId: followed,
      }),
    // `run` is identified by its key: a refetch of the same run must not rebuild the value.
    [
      runKey,
      run?.scenarioId,
      run?.scenarioVersionId,
      run?.networkRevisionId,
      sample,
      view,
      mode,
      layersKey,
      followed,
    ],
  );
  useHelperContext(value);
  return publish;
}

/** The run fields the registration needs. */
export function helperRunOf(
  run: {
    runId: string;
    scenarioId: string;
    scenarioVersionId: string;
    networkRevisionId: string;
    durationSeconds: number;
  } | null,
): ReplayHelperInput['run'] {
  if (run === null) return null;
  return {
    runId: run.runId,
    scenarioId: run.scenarioId,
    scenarioVersionId: run.scenarioVersionId,
    networkRevisionId: run.networkRevisionId,
    durationSeconds: run.durationSeconds,
  };
}
