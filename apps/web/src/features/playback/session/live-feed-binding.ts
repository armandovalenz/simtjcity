// Live feed binding (Requirements 7.2, 7.5, 13.4, 15.3 to 15.8, 15.10). Folds the three bus inputs
// that Requirement 15 allows (`realtime.telemetrySample`, `realtime.replayReady` and the
// `realtime.runState` slot) with the pure `reduceLiveFeed`. It owns no connection: no `connect`,
// `start` or `stop` member and no client of its own. Types only from `shared/events`.
import {
  emptyLiveFeed,
  reduceLiveFeed,
  type LiveEvent,
  type LiveFeedContext,
  type LiveFeedState,
  type LiveRunState,
} from '@simtj/playback';
import type { AppEventBus } from '../../../shared/events/event-bus';
import type { RunStateSnapshot } from '../../../shared/events/event-map';

export type LiveBus = Pick<AppEventBus, 'on' | 'subscribe'>;

/** Projects the shell snapshot to the minimal shape the core needs. */
export function toLiveRunState(snapshot: RunStateSnapshot): LiveRunState {
  if (snapshot === null) return null;
  return { runId: snapshot.runId, status: snapshot.displayedState.status };
}

/**
 * Subscribes and returns one unsubscribe for all three. `onChange` is called only when the state
 * object changed. Call it only while the view model accepts telemetry.
 */
export function bindLiveFeed(
  bus: LiveBus,
  getContext: () => LiveFeedContext,
  onChange: (state: LiveFeedState) => void,
  nowMs: () => number,
): () => void {
  let state = emptyLiveFeed(getContext().activeRunId);

  const apply = (build: (ctx: LiveFeedContext) => LiveEvent): void => {
    const ctx = getContext();
    let before = state;
    // The active run changed: start from an empty feed for the new run (15.6).
    if (ctx.activeRunId !== state.runId && ctx.activeRunId !== null) {
      before = emptyLiveFeed(ctx.activeRunId);
    }
    const next = reduceLiveFeed(before, build(ctx), ctx);
    if (next !== state) {
      state = next;
      onChange(state);
    }
  };

  const offSample = bus.on('realtime.telemetrySample', (payload) => {
    const { runId, ...sample } = payload;
    apply(() => ({ kind: 'telemetrySample', runId, atMs: nowMs(), sample }));
  });
  const offReady = bus.on('realtime.replayReady', (payload) => {
    apply(() => ({ kind: 'replayReady', runId: payload.runId, atMs: nowMs() }));
  });
  const offState = bus.subscribe('realtime.runState', (snapshot) => {
    apply(() => ({ kind: 'runState', state: toLiveRunState(snapshot), atMs: nowMs() }));
  });
  return () => {
    offSample();
    offReady();
    offState();
  };
}
