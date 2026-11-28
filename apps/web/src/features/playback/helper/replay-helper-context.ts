// What the AI Helper learns about the replay page (DC-52): the run, its scenario, and the playback
// state. Pure derivation plus one hook. The hook registers a content-stable value: the simulation
// time changes at most about once a second while playing, and at once on pause, seek, step and
// speed changes. It never runs from a render loop (the Three.js layer and the rAF chain stay out).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  HELPER_PLAYBACK_LAYERS,
  MAX_HELPER_ID_LIST,
  SumoIdSchema,
  type HelperMapFocus,
  type HelperPlaybackContext,
  type HelperPlaybackLayer,
  type HelperPlaybackView,
} from '@simtj/contracts';
import type { SimulationClock } from '@simtj/playback';
import { useHelperContext, type HelperContextValue } from '../../../shared';
import type { SelectionController } from '../selection/selection-controller';

/** How often the simulation time is re-published while the clock plays. */
export const HELPER_SIM_TIME_INTERVAL_MS = 1000;

/** Fields the shell adds to `HelperContextValue` in DC-52; typed here so it compiles either way. */
export type ReplayHelperValue = HelperContextValue & {
  runId?: string | undefined;
  playback?: HelperPlaybackContext | undefined;
  /** DC-53: SUMO traffic-light ids the user selected, and where the camera looks. */
  selectedSignalIds?: readonly string[] | undefined;
  focus?: HelperMapFocus | undefined;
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
  /** The replay selection (DC-53); omitted when the page has no selection store. */
  selection?:
    | { edgeIds: readonly string[]; junctionIds: readonly string[]; signalIds: readonly string[] }
    | undefined;
  /** Where the camera looks, already throttled by the publisher. */
  focus?: HelperMapFocus | null | undefined;
}

/** Valid SUMO ids only, at most the contract's list bound. */
export function validIds(ids: readonly string[]): string[] {
  return ids.filter((id) => SumoIdSchema.safeParse(id).success).slice(0, MAX_HELPER_ID_LIST);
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
  // The selected ids and the focus always travel with `networkRevisionId` (set above): an id means
  // nothing without its network revision.
  if (input.selection !== undefined) {
    value.selectedEdgeIds = validIds(input.selection.edgeIds);
    value.selectedJunctionIds = validIds(input.selection.junctionIds);
    value.selectedSignalIds = validIds(input.selection.signalIds);
  }
  if (input.focus !== undefined && input.focus !== null) value.focus = input.focus;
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
const NO_SUBSCRIBE = (): (() => void) => () => undefined;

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
  /** The replay selection store: its ids and focus are registered with the run. */
  selection?: SelectionController | null;
}

/**
 * Registers the replay context with the shell. Returns `refresh`, which publishes the current
 * clock and follow state at once (call it when the followed vehicle changes while paused).
 */
export function useReplayHelperContext(input: UseReplayHelperContextInput): () => void {
  const { run, clock, view, mode, layers, readFollowedVehicleId } = input;
  const store = input.selection ?? null;
  const selectionSnap = useSyncExternalStore(
    store === null ? NO_SUBSCRIBE : store.subscribe,
    () => store?.snapshot() ?? null,
    () => null,
  );
  const edgeKey = selectionSnap === null ? null : selectionSnap.ids.edges.join('\u0000');
  const junctionKey = selectionSnap === null ? null : selectionSnap.ids.junctions.join('\u0000');
  const signalKey = selectionSnap === null ? null : selectionSnap.ids.signals.join('\u0000');
  const focus = selectionSnap?.focus ?? null;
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
        selection:
          edgeKey === null || junctionKey === null || signalKey === null
            ? undefined
            : {
                edgeIds: edgeKey === '' ? [] : edgeKey.split('\u0000'),
                junctionIds: junctionKey === '' ? [] : junctionKey.split('\u0000'),
                signalIds: signalKey === '' ? [] : signalKey.split('\u0000'),
              },
        focus,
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
      edgeKey,
      junctionKey,
      signalKey,
      focus,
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
