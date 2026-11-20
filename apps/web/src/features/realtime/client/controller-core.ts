// Realtime_Controller core (Requirement 14, design "Realtime_Controller phases", RT-8, RT-9, RT-17).
// Private to the module: the shell only sees the `{ start, stop }` handle from `controller.ts`.
//
// Truthfulness rules this file enforces:
//  - `LIVE` is set only by the LiveLabelTracker: connected, run not terminal, and an authorized
//    event applied inside the stale window. It is cleared synchronously on drop, terminal status,
//    stop and session end.
//  - `final` is reached only through a `Run` from `GET /runs/{runId}`, never from MQTT alone.
//  - The token, the WSS URL and the client ID are never logged, stored or put on the bus.
import { buildRunTopics, type RunTopics, type TopicKind } from '@simtj/realtime/topics';
import type { ErrorCode, Run } from '@simtj/contracts';
import { newCorrelationId } from '../../../shared';
import type { ApiResult, RealtimeControllerDeps } from '../../../shared';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import { runsGet } from '../endpoints';
import { readAccessClaims, type AccessClaims } from '../model/access-claims';
import { buildClientId } from '../model/client-id';
import { initialDisplayedState, isTerminalStatus } from '../model/displayed-state';
import { LiveLabelTracker } from '../model/live';
import { decideLiveAccess } from '../model/live-access';
import { processMessage, reduceRunStatus } from '../model/reducer';
import { RECONNECT_POLICY, reconnectDelayMs } from '../model/reconnect-policy';
import { toRunStateSnapshot, type CoreError, type CoreState } from '../model/run-state';
import { buildWsUrl } from '../model/ws-url';
import { toRealtimeLogEntry } from './log';
import type { MqttConnection, MqttTransport } from './transport';

export interface ControllerPlatform {
  transport: MqttTransport;
  /** Monotonic; used for liveness and timers. */
  clock: { nowMs(): number };
  /** Wall clock in epoch ms; compared with the token's `exp` only. */
  epochMs: () => number;
  setTimer: (atMs: number, fn: () => void) => () => void;
  random: () => number;
  randomBytes: (n: number) => Uint8Array;
  setLiveLabel: (bus: RealtimeControllerDeps['bus'], v: 'LIVE' | null) => void;
}

export type CoreDeps = RealtimeControllerDeps & ControllerPlatform;

export interface RealtimeTargetIds {
  projectId: string;
  runId: string;
}

export interface ControllerCore {
  run(target: RealtimeTargetIds): Promise<void>;
  reconnect(): void;
  retryLoad(): void;
  shutdown(): void;
  snapshot(): RunStateSnapshot | null;
}

export const CONNECT_TIMEOUT_MS = 10_000;
export const RESYNC_QUEUE_LIMIT = 64;
export const VERIFY_REREAD_DELAYS_MS = [2_000, 4_000, 8_000] as const;
/** The refresh starts this many seconds before the access token expires (RT-9). */
export const REFRESH_LEAD_SECONDS = 240;
export const POLL_FIRST_DELAY_MS = 5_000;
export const POLL_MAX_DELAY_MS = 30_000;
/** Bounded backoff of the authoritative fallback poll: 5 s, 10 s, 20 s, then 30 s. */
export const pollDelayMs = (n: number): number =>
  Math.min(POLL_MAX_DELAY_MS, POLL_FIRST_DELAY_MS * 2 ** Math.min(n, 10));
const REFRESH_RETRY_MS = 30_000;
const REFRESH_GIVE_UP_SECONDS = 30;

interface Queued {
  kind: TopicKind;
  payload: Uint8Array;
  receivedAtMs: number;
}

interface Link {
  conn: MqttConnection;
  closed: boolean;
  detached: boolean;
  resyncing: boolean;
  queue: Queued[];
  offMessage: () => void;
  offClose: () => void;
}

type AttemptResult = 'ok' | 'failed' | 'fatal' | 'aborted' | 'final';

/** The Auth_Module rejects `getAccessToken()` with `NO_SESSION` once the session has ended. */
function isSessionGone(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const o = e as { message?: unknown; code?: unknown };
  return (
    o.message === 'NO_SESSION' || o.message === 'UNAUTHENTICATED' || o.code === 'UNAUTHENTICATED'
  );
}

export function createControllerCore(
  d: CoreDeps,
  publish: (s: RunStateSnapshot | null) => void,
): ControllerCore {
  let ids: RealtimeTargetIds = { projectId: d.projectId, runId: d.runId };
  let generation = 0;
  let running = false;
  let topics: RunTopics | null = null;
  let core: CoreState = freshCore();
  let active: Link | null = null;
  let pending: Link | null = null;
  let tracker: LiveLabelTracker | null = null;
  let lastPublished: string | null = null;
  let hasPublished = false;
  let replayEmitted = false;
  let verifying = false;
  let polling = false;
  let cycling = false;
  let loading = false;
  let currentExp: number | null = null;
  let cancelRefresh: (() => void) | null = null;
  const cancelWaits = new Set<() => void>();

  function freshCore(): CoreState {
    return {
      displayed: initialDisplayedState(ids.runId, ids.projectId),
      phase: 'loading',
      outcome: null,
      error: null,
      connection: null,
      connectedAt: null,
    };
  }

  const alive = (g: number): boolean => running && g === generation;
  // Accessors defeat control-flow narrowing of these mutable variables across awaits.
  const activeLink = (): Link | null => active;
  const pendingLink = (): Link | null => pending;
  const expNow = (): number | null => currentExp;
  const isFinal = (): boolean => core.phase === 'final';
  const isVerifying = (): boolean => verifying;

  function log(
    category: string,
    fields: Record<string, unknown> = {},
    level: 'info' | 'warn' | 'error' = 'warn',
  ): void {
    d.logger.log(
      toRealtimeLogEntry(category, { event: 'realtime', runId: ids.runId, ...fields }, level),
    );
  }

  function publishSnapshot(): void {
    if (!running) return;
    const snapshot = toRunStateSnapshot(core, d.clock.nowMs());
    const text = JSON.stringify(snapshot);
    if (text === lastPublished) return;
    lastPublished = text;
    hasPublished = true;
    publish(snapshot);
  }

  function refreshLive(): void {
    tracker?.update({
      connection: core.connection,
      status: core.displayed.status,
      lastEventAt: core.displayed.lastEventAt,
      connectedAt: core.connectedAt,
    });
    publishSnapshot();
  }

  function wait(ms: number, g: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let cancel: () => void = () => undefined;
      const stop = (): void => {
        cancel();
        cancelWaits.delete(stop);
        resolve(false);
      };
      cancel = d.setTimer(d.clock.nowMs() + ms, () => {
        cancelWaits.delete(stop);
        resolve(alive(g));
      });
      cancelWaits.add(stop);
    });
  }

  function toCoreError(envelope: {
    code: string;
    correlationId: string;
    retryable: boolean;
  }): CoreError {
    return {
      code: (envelope.code === 'UNKNOWN' ? 'INTERNAL_ERROR' : envelope.code) as ErrorCode,
      correlationId: envelope.correlationId,
      retryable: envelope.retryable,
    };
  }

  function fetchRun(): Promise<ApiResult<Run>> {
    return d.api.send(runsGet, { params: { runId: ids.runId } });
  }

  function fold(run: Run, mode: 'resync' | 'afterCompleted'): void {
    const r = reduceRunStatus(core.displayed, { kind: 'authoritative', run, mode });
    core.displayed = r.state;
    if (r.conflict !== null) log('REALTIME_STATE_CONFLICT', {}, 'warn');
  }

  // ---- links -----------------------------------------------------------------------------

  function detach(link: Link): void {
    link.detached = true;
    link.offMessage();
    link.offClose();
  }

  function endLink(link: Link): void {
    detach(link);
    link.conn.end().catch(() => undefined);
  }

  function closeAllLinks(): void {
    cancelRefresh?.();
    cancelRefresh = null;
    for (const link of [active, pending]) if (link !== null) endLink(link);
    active = null;
    pending = null;
  }

  async function openLink(token: string, claims: AccessClaims, g: number): Promise<Link | null> {
    if (topics === null) return null;
    const url = buildWsUrl({
      iotEndpoint: d.config.iotEndpoint,
      envName: d.config.envName,
      runId: ids.runId,
      token,
    });
    const clientId = buildClientId(claims.sub, d.randomBytes);
    let conn: MqttConnection;
    try {
      conn = await d.transport.connect({ url, clientId, connectTimeoutMs: CONNECT_TIMEOUT_MS });
    } catch {
      // The error text can carry the URL, so only the category is logged.
      if (alive(g)) log('REALTIME_CONNECT_FAILED');
      return null;
    }
    if (!alive(g)) {
      conn.end().catch(() => undefined);
      return null;
    }
    const link: Link = {
      conn,
      closed: false,
      detached: false,
      resyncing: true,
      queue: [],
      offMessage: () => undefined,
      offClose: () => undefined,
    };
    link.offMessage = conn.onMessage((topic, payload) => {
      onMessage(link, g, topic, payload);
    });
    link.offClose = conn.onClose(() => {
      onClose(link, g);
    });
    try {
      const sub = await conn.subscribe([topics.events, topics.telemetry]);
      if (sub.failed.length > 0) throw new Error('subscription refused');
    } catch {
      endLink(link);
      if (alive(g)) log('REALTIME_SUBSCRIBE_FAILED');
      return null;
    }
    if (link.closed || !alive(g)) {
      endLink(link);
      return null;
    }
    return link;
  }

  function onMessage(link: Link, g: number, topic: string, payload: Uint8Array): void {
    if (link.detached || !alive(g) || topics === null) return;
    const kind: TopicKind | null =
      topic === topics.events ? 'events' : topic === topics.telemetry ? 'telemetry' : null;
    if (kind === null) {
      log('EVENT_MISROUTED');
      return;
    }
    const queued: Queued = { kind, payload, receivedAtMs: d.clock.nowMs() };
    if (link.resyncing) {
      link.queue.push(queued);
      if (link.queue.length > RESYNC_QUEUE_LIMIT) link.queue.shift();
      return;
    }
    applyMessage(queued, g);
  }

  function onClose(link: Link, g: number): void {
    if (link.detached) return;
    link.closed = true;
    link.offMessage();
    if (link === pending) {
      pending = null;
      scheduleRefreshRetry(g);
      return;
    }
    if (link === active && alive(g)) handleDrop(g);
  }

  function applyMessage(m: Queued, g: number): void {
    const r = processMessage(core.displayed, m);
    if (r.rejected !== null) {
      log(r.rejected.category, { ...r.rejected.ids });
      return;
    }
    core.displayed = r.state;
    if (r.outcome === 'STALE' || r.outcome === 'TERMINAL_IGNORED') {
      log(`EVENT_${r.outcome}`, { sequence: r.state.lastEventsSequence }, 'info');
    }
    if (r.warningsTruncatedNow) log('REALTIME_WARNINGS_TRUNCATED');
    if (r.partialSampleFlushed) {
      log('TELEMETRY_PARTIAL_SAMPLE', { sequence: core.displayed.lastTelemetrySequence }, 'info');
    }
    if (r.telemetry !== null) {
      // A false return means the bus guard dropped it and already logged.
      d.bus.emit('realtime.telemetrySample', { runId: ids.runId, ...r.telemetry });
    }
    refreshLive();
    if (r.completed) void verify(g);
    else if (core.displayed.progressPercent === 100 && !isTerminalStatus(core.displayed.status)) {
      // Progress reached 100 %: the terminal events may be lost, so confirm with a read.
      startPoll(g);
    }
  }

  // ---- load, resync, finalize --------------------------------------------------------------

  function finalize(run: Run): void {
    closeAllLinks();
    core.phase = 'final';
    core.error = null;
    core.connection = null;
    core.connectedAt = null;
    if (run.status === 'SUCCEEDED' && run.resultManifestS3Key !== undefined) {
      core.outcome = { kind: 'replayReady', projectId: run.projectId };
      if (!replayEmitted) {
        replayEmitted = true;
        d.bus.emit('realtime.replayReady', {
          runId: run.runId,
          projectId: run.projectId,
          correlationId: run.correlationId,
        });
      }
    } else if (run.status === 'FAILED') {
      core.outcome = {
        kind: 'failed',
        failureCategory: run.failure?.category ?? 'INFRASTRUCTURE_ERROR',
        correlationId: run.correlationId,
      };
    } else if (run.status === 'CANCELLED') {
      core.outcome = { kind: 'cancelled' };
    }
    refreshLive();
  }

  async function load(g: number): Promise<'connect' | 'stop'> {
    loading = true;
    try {
      core.phase = 'loading';
      core.error = null;
      refreshLive();
      const res = await fetchRun();
      if (!alive(g)) return 'stop';
      if (!res.ok) {
        core.phase = 'loadFailed';
        core.error = toCoreError(res.error.envelope);
        log('REALTIME_LOAD_FAILED', { correlationId: res.error.envelope.correlationId });
        refreshLive();
        return 'stop';
      }
      fold(res.data, 'resync');
      if (isTerminalStatus(res.data.status)) {
        finalize(res.data);
        return 'stop';
      }
      core.phase = 'connecting';
      refreshLive();
      return 'connect';
    } finally {
      loading = false;
    }
  }

  async function resyncLink(
    link: Link,
    g: number,
    isPending: boolean,
  ): Promise<'ok' | 'failed' | 'fatal' | 'aborted' | 'final'> {
    const res = await fetchRun();
    if (!alive(g)) return 'aborted';
    if (link.closed) return 'failed';
    if (!res.ok) {
      endLink(link);
      const code = res.error.envelope.code;
      log('REALTIME_RESYNC_FAILED', { correlationId: res.error.envelope.correlationId });
      if (isPending) return 'failed';
      core.error = toCoreError(res.error.envelope);
      if (code === 'NOT_FOUND' || code === 'FORBIDDEN') {
        core.phase = 'loadFailed';
        core.connection = { kind: 'offline' };
        refreshLive();
        return 'fatal';
      }
      refreshLive();
      return 'failed';
    }
    fold(res.data, 'resync');
    if (isTerminalStatus(res.data.status)) {
      endLink(link);
      finalize(res.data);
      return 'final';
    }
    const queued = link.queue;
    link.queue = [];
    link.resyncing = false;
    for (const m of queued) applyMessage(m, g);
    return 'ok';
  }

  function activate(link: Link, claims: AccessClaims, g: number): void {
    active = link;
    core.error = null;
    core.phase = 'live';
    core.connection = { kind: 'connected' };
    core.connectedAt = d.clock.nowMs();
    currentExp = claims.exp;
    armRefresh(g);
    refreshLive();
  }

  async function attempt(g: number): Promise<AttemptResult> {
    let token: string;
    try {
      token = await d.getAccessToken();
    } catch (e) {
      if (!alive(g)) return 'aborted';
      if (isSessionGone(e)) {
        log('REALTIME_SESSION_ENDED', {}, 'info');
        shutdown();
        return 'aborted';
      }
      log('REALTIME_TOKEN_UNAVAILABLE');
      return 'failed';
    }
    if (!alive(g)) return 'aborted';
    const claims = readAccessClaims(token);
    if (claims === null) {
      log('REALTIME_TOKEN_UNREADABLE');
      return 'failed';
    }
    const link = await openLink(token, claims, g);
    if (link === null) return alive(g) ? 'failed' : 'aborted';
    const result = await resyncLink(link, g, false);
    if (result !== 'ok') return result;
    if (link.closed) return 'failed';
    activate(link, claims, g);
    return 'ok';
  }

  async function runCycle(g: number, from: number): Promise<void> {
    if (cycling) return;
    cycling = true;
    try {
      for (let n = from; n <= RECONNECT_POLICY.maxAttempts; n += 1) {
        core.connection = { kind: 'reconnecting', attempt: n };
        refreshLive();
        if (!(await wait(reconnectDelayMs(n, d.random), g))) return;
        const r = await attempt(g);
        if (r !== 'failed') return;
      }
      if (!alive(g)) return;
      core.connection = { kind: 'offline' };
      refreshLive();
      startPoll(g);
    } finally {
      cycling = false;
    }
  }

  async function connectFlow(g: number): Promise<void> {
    const r = await attempt(g);
    if (r === 'failed' && alive(g)) await runCycle(g, 1);
  }

  function handleDrop(g: number): void {
    cancelRefresh?.();
    cancelRefresh = null;
    if (pending !== null) {
      endLink(pending);
      pending = null;
    }
    active = null;
    core.displayed = { ...core.displayed, lastEventAt: null };
    core.connectedAt = null;
    if (isTerminalStatus(core.displayed.status) || core.phase === 'final') {
      core.connection = null;
      refreshLive();
      return;
    }
    core.phase = 'connecting';
    core.connection = { kind: 'reconnecting', attempt: 1 };
    refreshLive();
    void runCycle(g, 1).catch(() => {
      log('REALTIME_RECONNECT_FAILED', {}, 'error');
    });
  }

  // ---- run.completed verification (6.1, RT-8) -----------------------------------------------

  async function verify(g: number): Promise<void> {
    if (verifying) return;
    verifying = true;
    try {
      core.phase = 'verifying';
      refreshLive();
      const delays = [0, ...VERIFY_REREAD_DELAYS_MS];
      for (const delay of delays) {
        if (delay > 0 && !(await wait(delay, g))) return;
        const res = await fetchRun();
        if (!alive(g)) return;
        if (res.ok) {
          fold(res.data, 'afterCompleted');
          if (isTerminalStatus(res.data.status)) {
            finalize(res.data);
            return;
          }
          core.error = null;
          refreshLive();
        } else {
          core.error = toCoreError(res.error.envelope);
          log('REALTIME_VERIFY_FAILED', { correlationId: res.error.envelope.correlationId });
          refreshLive();
        }
      }
    } finally {
      verifying = false;
      // Re-reads exhausted without a terminal status: keep asking, with a longer backoff.
      if (alive(g) && !isFinal()) startPoll(g);
    }
  }

  // ---- fallback poll of GET /runs/{runId} (Requirement 21) -------------------------------------

  function startPoll(g: number): void {
    if (polling || verifying || !alive(g) || isFinal()) return;
    polling = true;
    void (async () => {
      try {
        for (let n = 0; ; n += 1) {
          if (!(await wait(pollDelayMs(n), g))) return;
          if (isFinal()) return;
          if (isVerifying()) continue;
          const res = await fetchRun();
          if (!alive(g) || isFinal()) return;
          if (!res.ok) {
            log('REALTIME_POLL_FAILED', { correlationId: res.error.envelope.correlationId });
            continue;
          }
          fold(res.data, 'resync');
          if (isTerminalStatus(res.data.status)) {
            finalize(res.data);
            return;
          }
          refreshLive();
        }
      } catch {
        log('REALTIME_POLL_FAILED', {}, 'error');
      } finally {
        polling = false;
      }
    })();
  }

  // ---- make-before-break token refresh (RT-9, 11.2) -----------------------------------------

  function armRefresh(g: number): void {
    cancelRefresh?.();
    cancelRefresh = null;
    if (currentExp === null) return;
    const delay = Math.max(0, (currentExp - REFRESH_LEAD_SECONDS) * 1000 - d.epochMs());
    cancelRefresh = d.setTimer(d.clock.nowMs() + delay, () => {
      cancelRefresh = null;
      void refreshTokens(g).catch(() => {
        log('REALTIME_REFRESH_FAILED', {}, 'error');
      });
    });
  }

  function scheduleRefreshRetry(g: number): void {
    if (!alive(g) || active === null || currentExp === null) return;
    if (d.epochMs() + REFRESH_RETRY_MS >= (currentExp - REFRESH_GIVE_UP_SECONDS) * 1000) return;
    cancelRefresh?.();
    cancelRefresh = d.setTimer(d.clock.nowMs() + REFRESH_RETRY_MS, () => {
      cancelRefresh = null;
      void refreshTokens(g).catch(() => {
        log('REALTIME_REFRESH_FAILED', {}, 'error');
      });
    });
  }

  async function refreshTokens(g: number): Promise<void> {
    if (!alive(g) || active === null || pending !== null) return;
    let token: string;
    try {
      token = await d.getAccessToken();
    } catch (e) {
      if (!alive(g)) return;
      if (isSessionGone(e)) {
        shutdown();
        return;
      }
      scheduleRefreshRetry(g);
      return;
    }
    if (!alive(g) || activeLink() === null) return;
    const claims = readAccessClaims(token);
    const knownExp = expNow();
    if (claims === null || knownExp === null || claims.exp <= knownExp) {
      scheduleRefreshRetry(g);
      return;
    }
    const link = await openLink(token, claims, g);
    if (link === null) {
      scheduleRefreshRetry(g);
      return;
    }
    pending = link;
    const result = await resyncLink(link, g, true);
    if (!alive(g)) return;
    if (result !== 'ok' || link.closed || activeLink() === null) {
      if (pendingLink() === link) pending = null;
      if (result === 'failed' || link.closed) {
        endLink(link);
        scheduleRefreshRetry(g);
      }
      return;
    }
    const old = active;
    pending = null;
    active = link;
    currentExp = claims.exp;
    endLink(old);
    armRefresh(g);
  }

  // ---- public surface ----------------------------------------------------------------------

  function shutdown(): void {
    const wasRunning = running;
    running = false;
    generation += 1;
    for (const stop of [...cancelWaits]) stop();
    cancelWaits.clear();
    tracker?.dispose();
    tracker = null;
    closeAllLinks();
    if (wasRunning && hasPublished && d.bus.get('realtime.runState')?.runId === ids.runId) {
      publish(null);
    }
    hasPublished = false;
    lastPublished = null;
  }

  async function run(target: RealtimeTargetIds): Promise<void> {
    if (running) shutdown();
    ids = target;
    generation += 1;
    const g = generation;
    running = true;
    core = freshCore();
    active = null;
    pending = null;
    lastPublished = null;
    hasPublished = false;
    replayEmitted = false;
    verifying = false;
    polling = false;
    cycling = false;
    currentExp = null;
    topics = buildRunTopics(d.config.envName, target.projectId, target.runId);
    tracker = new LiveLabelTracker({
      clock: d.clock,
      setTimer: d.setTimer,
      setLabel: (v) => {
        d.setLiveLabel(d.bus, v);
      },
      onChange: (derived) => {
        publishSnapshot();
        // The stale window elapsed with no event: ask the authoritative read (Requirement 21).
        if (derived.stale) startPoll(g);
      },
    });

    let token: string;
    try {
      token = await d.getAccessToken();
    } catch (e) {
      if (!alive(g)) return;
      if (isSessionGone(e)) {
        log('REALTIME_SESSION_ENDED', {}, 'info');
        shutdown();
        return;
      }
      throw e;
    }
    if (!alive(g)) return;
    const claims = readAccessClaims(token);
    if (!decideLiveAccess(claims?.role ?? null)) {
      // 13.2, 13.4: no read, no connection, no snapshot, no label.
      log('REALTIME_LIVE_NOT_ALLOWED', {}, 'info');
      running = false;
      tracker.dispose();
      tracker = null;
      return;
    }
    const next = await load(g);
    if (next === 'connect' && alive(g)) {
      void connectFlow(g).catch(() => {
        log('REALTIME_CONNECT_FLOW_FAILED', { correlationId: newCorrelationId() }, 'error');
      });
    }
  }

  return {
    run,
    reconnect() {
      if (!running || cycling || core.connection?.kind !== 'offline') return;
      const g = generation;
      core.phase = 'connecting';
      core.error = null;
      void runCycle(g, 1).catch(() => {
        log('REALTIME_RECONNECT_FAILED', {}, 'error');
      });
    },
    retryLoad() {
      if (!running || loading || core.phase !== 'loadFailed') return;
      const g = generation;
      void load(g)
        .then((next) => (next === 'connect' && alive(g) ? connectFlow(g) : undefined))
        .catch(() => {
          log('REALTIME_LOAD_FAILED', {}, 'error');
        });
    },
    shutdown,
    snapshot: () => (running ? toRunStateSnapshot(core, d.clock.nowMs()) : null),
  };
}
