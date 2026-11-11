// Live feed (Requirements 7.2 to 7.5, 13.4, 15.3 to 15.8, 15.10). A pure fold of
// the three bus inputs Requirement 15 allows. Playback_Core cannot import the web
// shell, so the feature binding maps `RunStateSnapshot` to `LiveRunState` first.
import type { RunStatus, TelemetrySample } from '@simtj/contracts';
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
  lastSample: TelemetrySample | null;
  replayReadyReceived: boolean;
  liveStatus: RunStatus | null;
}

export interface TelemetryDot {
  vehicleId: string;
  position: readonly [number, number];
}

export function emptyLiveFeed(runId: RunId | null): LiveFeedState {
  return {
    runId,
    lastSampleAtMs: null,
    lastSample: null,
    replayReadyReceived: false,
    liveStatus: null,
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
  return s.lastSample.vehicles.map((v) => ({
    vehicleId: v.vehicleId,
    position: [v.position[0], v.position[1]] as const,
  }));
}
