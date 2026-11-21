// Live feed (Requirements 7.2 to 7.5, 13.4, 15.3 to 15.8, 15.10). A pure fold of
// the three bus inputs Requirement 15 allows. Playback_Core cannot import the web
// shell, so the feature binding maps `RunStateSnapshot` to `LiveRunState` first.
import type { RunStatus, TelemetrySample, TelemetryVehicle } from '@simtj/contracts';
import type { RunId } from '@simtj/contracts';
import { isTelemetryFresh, isTerminalStatus } from './view-model.js';

/** Projection of the shell's `RunStateSnapshot`; `null` when no controller runs. */
export type LiveRunState = { runId: RunId; status: RunStatus | null } | null;

export type LiveEvent =
  | { kind: 'telemetrySample'; runId: RunId; atMs: number; sample: TelemetrySample }
  | { kind: 'replayReady'; runId: RunId; atMs: number }
  | { kind: 'runState'; state: LiveRunState; atMs: number };

export interface LiveFeedContext {
  activeRunId: RunId | null;
  viewLive: boolean;
  /** Status from the last `GET /runs/{runId}`. */
  fetchedStatus: RunStatus | null;
}

export interface LiveFeedState {
  runId: RunId | null;
  lastSampleAtMs: number | null;
  /** The latest accepted part (DC-45); `shownVehicles` holds the vehicles to draw. */
  lastSample: TelemetrySample | null;
  /** Vehicles of the last COMPLETE sample (all parts, ADR-013). Replaced only when a sample completes. */
  shownVehicles: readonly TelemetryVehicle[];
  /** Parts of the sample being assembled: same `simTimeSeconds`, consecutive `part` numbers. */
  pending: {
    simTimeSeconds: number;
    lastPart: number;
    vehicles: readonly TelemetryVehicle[];
  } | null;
  replayReadyReceived: boolean;
  liveStatus: RunStatus | null;
}

export interface TelemetryDot {
  vehicleId: string;
  position: readonly [number, number];
  /** Present when the sample carried `vehicleType` (DC-45). */
  vehicleType?: string;
}

export function emptyLiveFeed(runId: RunId | null): LiveFeedState {
  return {
    runId,
    lastSampleAtMs: null,
    lastSample: null,
    shownVehicles: [],
    pending: null,
    replayReadyReceived: false,
    liveStatus: null,
  };
}
/**
 * Folds one part into the sample being assembled (ADR-013). Part 1 starts a sample; part n > 1
 * extends it only when it has the same `simTimeSeconds` and `n = lastPart + 1`, otherwise the
 * part is not attached (the partial sample is abandoned). The drawn set changes only when the
 * last part (`part === partCount`) completes the sample, so dots never flash a partial fleet.
 */
function foldPart(
  s: LiveFeedState,
  sample: TelemetrySample,
): Pick<LiveFeedState, 'shownVehicles' | 'pending'> {
  let pending = s.pending;
  if (sample.part === 1) {
    pending = { simTimeSeconds: sample.simTimeSeconds, lastPart: 0, vehicles: [] };
  } else if (
    pending === null ||
    pending.simTimeSeconds !== sample.simTimeSeconds ||
    pending.lastPart + 1 !== sample.part
  ) {
    return { shownVehicles: s.shownVehicles, pending: null };
  }
  const vehicles = pending.vehicles.concat(sample.vehicles);
  if (sample.part === sample.partCount) return { shownVehicles: vehicles, pending: null };
  return {
    shownVehicles: s.shownVehicles,
    pending: { ...pending, lastPart: sample.part, vehicles },
  };
}

/**
 * Returns the same object for an event of another run, with no active run, or
 * without `run.viewLive` (15.6, 13.4). A `null` snapshot clears `liveStatus` only.
 * Samples after `replayReady` are dropped (7.4, 7.5).
 */
export function reduceLiveFeed(
  s: LiveFeedState,
  e: LiveEvent,
  ctx: LiveFeedContext,
): LiveFeedState {
  if (ctx.activeRunId === null || !ctx.viewLive) return s;
  switch (e.kind) {
    case 'telemetrySample':
      if (e.runId !== ctx.activeRunId || s.replayReadyReceived) return s;
      return {
        ...s,
        ...foldPart(s, e.sample),
        runId: ctx.activeRunId,
        lastSample: e.sample,
        lastSampleAtMs: e.atMs,
      };
    case 'replayReady':
      if (e.runId !== ctx.activeRunId || s.replayReadyReceived) return s;
      return { ...s, runId: ctx.activeRunId, replayReadyReceived: true };
    case 'runState': {
      // A terminal live status is absorbing (design "Live feed"): neither a stopped controller
      // (`null`) nor a stale non-terminal snapshot may revive LIVE for the same run.
      if (isTerminalStatus(s.liveStatus)) return s;
      if (e.state === null) return s.liveStatus === null ? s : { ...s, liveStatus: null };
      if (e.state.runId !== ctx.activeRunId) return s;
      if (s.liveStatus === e.state.status) return s;
      return { ...s, runId: ctx.activeRunId, liveStatus: e.state.status };
    }
  }
}

/** The terminal one of the two statuses (fetched wins a tie); the fetched one otherwise. Terminal is absorbing. */
export function effectiveRunStatus(
  fetched: RunStatus | null,
  live: RunStatus | null,
): RunStatus | null {
  if (isTerminalStatus(fetched)) return fetched;
  if (isTerminalStatus(live)) return live;
  return fetched ?? live;
}

/** The dots to draw: only for an active, non-terminal, fresh, not-yet-replayable live run (15.10). */
export function liveDots(
  s: LiveFeedState,
  ctx: LiveFeedContext,
  nowMs: number,
): readonly TelemetryDot[] {
  if (!ctx.viewLive || ctx.activeRunId === null || s.lastSample === null) return [];
  if (s.runId !== ctx.activeRunId) return [];
  if (isTerminalStatus(effectiveRunStatus(ctx.fetchedStatus, s.liveStatus))) return [];
  if (!isTelemetryFresh(s.lastSampleAtMs, nowMs) || s.replayReadyReceived) return [];
  return s.shownVehicles.map((v) => ({
    vehicleId: v.vehicleId,
    position: [v.position[0], v.position[1]] as const,
    ...(v.vehicleType === undefined ? {} : { vehicleType: v.vehicleType }),
  }));
}
