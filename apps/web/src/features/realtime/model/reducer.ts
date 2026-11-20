// Run_Status_Reducer (Requirements 3, 4, 5.5, 6.6; design RT-6, RT-7, RT-8). Pure: no I/O, no
// clock, no randomness (3.7). The caller supplies `receivedAtMs` from its monotonic clock.
import {
  isNewerEvent,
  type Run,
  type RunEvent,
  type RunStatus,
  type TelemetrySample,
} from '@simtj/contracts';
import type { TopicKind } from '@simtj/realtime/topics';
import {
  LIFECYCLE_RANK,
  MAX_DISPLAYED_WARNINGS,
  isTerminalStatus,
  type DisplayedState,
  type DisplayedWarning,
} from './displayed-state';
import { foldTelemetryPart } from './telemetry-assembly';
import { gateMessage, type GateResult } from './gate';

export type ReducerInput =
  | { kind: 'event'; topic: TopicKind; event: RunEvent; receivedAtMs: number }
  | { kind: 'authoritative'; run: Run; mode: 'resync' | 'afterCompleted' };

export type ReduceOutcome = 'APPLIED' | 'STALE' | 'TERMINAL_IGNORED' | 'DUPLICATE' | 'FOLDED';

export interface ReduceResult {
  state: DisplayedState;
  outcome: ReduceOutcome;
  /** `REALTIME_STATE_CONFLICT` when set. */
  conflict: { displayed: RunStatus; authoritative: RunStatus } | null;
  /** Sample to emit on the bus (5.6). */
  telemetry: TelemetrySample | null;
  /** A `run.completed`, or the first event that made the status terminal, was applied: verify against the stored run (6.1). */
  completed: boolean;
  /** The warning list was trimmed for the first time in this run. */
  warningsTruncatedNow: boolean;
  /** An incomplete sample was published because the next sample started (ADR-013). */
  partialSampleFlushed: boolean;
}

/** RT-7: the percentage is a function of the status and the highest progress event. */
export function percentFor(status: RunStatus | null, progress: number | null): number | null {
  if (status === null) return null;
  switch (status) {
    case 'RUNNING':
      return progress;
    case 'FINALIZING':
    case 'SUCCEEDED':
      return 100;
    default:
      return null;
  }
}

const result = (
  state: DisplayedState,
  outcome: ReduceOutcome,
  extra: Partial<Omit<ReduceResult, 'state' | 'outcome'>> = {},
): ReduceResult => ({
  state,
  outcome,
  conflict: null,
  telemetry: null,
  completed: false,
  warningsTruncatedNow: false,
  partialSampleFlushed: false,
  ...extra,
});

const higherRank = (a: RunStatus | null, b: RunStatus): RunStatus =>
  a !== null && LIFECYCLE_RANK[a] > LIFECYCLE_RANK[b] ? a : b;

function reduceWarning(
  s: DisplayedState,
  event: Extract<RunEvent, { type: 'run.warning' }>,
  receivedAtMs: number,
): ReduceResult {
  if (s.warnings.some((w) => w.sequence === event.sequence)) return result(s, 'DUPLICATE');
  const added: DisplayedWarning = {
    sequence: event.sequence,
    code: event.code,
    message: event.message,
  };
  const sorted = [...s.warnings, added].sort((a, b) => a.sequence - b.sequence);
  const overflow = sorted.length > MAX_DISPLAYED_WARNINGS;
  const kept = overflow ? sorted.slice(sorted.length - MAX_DISPLAYED_WARNINGS) : sorted;
  // The new warning was the lowest of a full list: nothing changes.
  if (!kept.includes(added)) return result(s, 'DUPLICATE');
  const warningsTruncatedNow = overflow && !s.warningsTruncated;
  return result(
    {
      ...s,
      warnings: kept,
      warningsTruncated: s.warningsTruncated || overflow,
      lastEventAt: receivedAtMs,
    },
    'APPLIED',
    { warningsTruncatedNow },
  );
}

function reduceEvent(
  s: DisplayedState,
  topic: TopicKind,
  event: RunEvent,
  receivedAtMs: number,
): ReduceResult {
  if (event.type === 'run.warning') return reduceWarning(s, event, receivedAtMs);

  if (event.type === 'run.telemetry') {
    if (topic !== 'telemetry') return result(s, 'STALE');
    if (isTerminalStatus(s.status)) return result(s, 'TERMINAL_IGNORED');
    const folded = foldTelemetryPart(
      {
        publishedSequence: s.lastTelemetrySequence,
        published: s.latestTelemetry,
        assembly: s.telemetryAssembly,
        partialSamples: s.partialSamples,
      },
      event,
    );
    if (!folded.accepted) return result(s, 'STALE');
    return result(
      {
        ...s,
        lastTelemetrySequence: folded.publishedSequence,
        latestTelemetry: folded.published,
        telemetryAssembly: folded.assembly,
        partialSamples: folded.partialSamples,
      },
      'APPLIED',
      { telemetry: event.sample, partialSampleFlushed: folded.partialFlushed },
    );
  }

  // run.progress, run.stage, run.completed: the sequence guard (3.1), then terminal absorption.
  if (!isNewerEvent(s.lastEventsSequence, event)) return result(s, 'STALE');
  if (isTerminalStatus(s.status)) return result(s, 'TERMINAL_IGNORED');

  const eventStatus: RunStatus = event.type === 'run.stage' ? event.toStatus : event.status;
  const status = higherRank(s.status, eventStatus);
  const progress =
    event.type === 'run.progress' && event.status === 'RUNNING'
      ? event.progressPercent
      : s.progressPercent;
  const next: DisplayedState = {
    ...s,
    status,
    progressPercent: percentFor(status, progress),
    lastEventsSequence: event.sequence,
    lastEventAt: receivedAtMs,
    lastCompletedStatus: event.type === 'run.completed' ? event.status : s.lastCompletedStatus,
  };
  // The producers emit the terminal `run.stage` (counter 0) before `run.completed` (counter 1), so
  // the stage event alone moves the status to terminal and the completed event is then absorbed.
  // Either one asks for verification against the stored run (6.1, Requirement 21).
  const reachedTerminal = isTerminalStatus(status) && !isTerminalStatus(s.status);
  return result(next, 'APPLIED', {
    completed: event.type === 'run.completed' || reachedTerminal,
  });
}

function reduceAuthoritative(
  s: DisplayedState,
  run: Run,
  mode: 'resync' | 'afterCompleted',
): ReduceResult {
  if (mode === 'afterCompleted') {
    const conflict =
      s.lastCompletedStatus !== null && s.lastCompletedStatus !== run.status && s.status !== null
        ? { displayed: s.status, authoritative: run.status }
        : null;
    return result(
      {
        ...s,
        status: run.status,
        progressPercent: percentFor(run.status, s.progressPercent),
        authoritativeRun: run,
      },
      'FOLDED',
      { conflict },
    );
  }
  const terminal = isTerminalStatus(run.status);
  const status = terminal ? run.status : higherRank(s.status, run.status);
  const conflict =
    terminal && s.status !== null && isTerminalStatus(s.status) && s.status !== run.status
      ? { displayed: s.status, authoritative: run.status }
      : null;
  return result(
    {
      ...s,
      status,
      progressPercent: percentFor(status, s.progressPercent),
      authoritativeRun: run,
    },
    'FOLDED',
    { conflict },
  );
}

export function reduceRunStatus(s: DisplayedState, i: ReducerInput): ReduceResult {
  return i.kind === 'event'
    ? reduceEvent(s, i.topic, i.event, i.receivedAtMs)
    : reduceAuthoritative(s, i.run, i.mode);
}

export interface ProcessedMessage extends Omit<ReduceResult, 'outcome'> {
  outcome: ReduceOutcome | 'REJECTED';
  rejected: Extract<GateResult, { ok: false }> | null;
}

/** Gate, then reducer. A rejected message returns the input state object unchanged (2.6). */
export function processMessage(
  s: DisplayedState,
  m: { kind: TopicKind; payload: Uint8Array; receivedAtMs: number },
): ProcessedMessage {
  const gated = gateMessage({ kind: m.kind, payload: m.payload, runId: s.runId });
  if (!gated.ok) {
    return {
      state: s,
      outcome: 'REJECTED',
      conflict: null,
      telemetry: null,
      completed: false,
      warningsTruncatedNow: false,
      partialSampleFlushed: false,
      rejected: gated,
    };
  }
  const reduced = reduceRunStatus(s, {
    kind: 'event',
    topic: m.kind,
    event: gated.event,
    receivedAtMs: m.receivedAtMs,
  });
  return { ...reduced, rejected: null };
}
