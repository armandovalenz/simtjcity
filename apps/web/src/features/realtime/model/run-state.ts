// Run_State_Channel projection (Requirement 14.4, RT-17). Pure. Only display data leaves the core:
// no token, URL, client ID, `resultManifestS3Key`, email or Caller_Subject. The shape is the shell's
// strict `RunStateSnapshotSchema` (X-13).
import type { ErrorCode, FailureCategory } from '@simtj/contracts';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import type { DisplayedState } from './displayed-state';
import { deriveLive, type ConnectionState } from './live';

/** Controller phases. `resyncing` is shown as `connecting`; `denied` and `stopped` never publish. */
export type CorePhase =
  'loading' | 'loadFailed' | 'connecting' | 'resyncing' | 'live' | 'verifying' | 'final';

export type CoreOutcome =
  | { kind: 'replayReady'; projectId: string }
  | { kind: 'failed'; failureCategory: FailureCategory; correlationId: string }
  | { kind: 'cancelled' };

export interface CoreError {
  code: ErrorCode;
  correlationId: string;
  retryable: boolean;
}

export interface CoreState {
  displayed: DisplayedState;
  phase: CorePhase;
  outcome: CoreOutcome | null;
  error: CoreError | null;
  connection: ConnectionState | null;
  connectedAt: number | null;
}

export function toRunStateSnapshot(core: CoreState, nowMs: number): RunStateSnapshot {
  const d = core.displayed;
  const live = deriveLive(
    {
      connection: core.connection,
      status: d.status,
      lastEventAt: d.lastEventAt,
      connectedAt: core.connectedAt,
    },
    nowMs,
  );
  return {
    runId: d.runId,
    displayedState: {
      status: d.status,
      progressPercent: d.progressPercent,
      warnings: d.warnings.map((w) => ({
        sequence: w.sequence,
        code: w.code,
        message: w.message,
      })),
      lastEventsSequence: d.lastEventsSequence,
      lastTelemetrySequence: d.lastTelemetrySequence,
      latestTelemetry: d.latestTelemetry,
      lastEventAt: d.lastEventAt,
      phase: core.phase === 'resyncing' ? 'connecting' : core.phase,
      stale: live.stale,
      outcome: core.outcome,
      error: core.error,
    },
    connection: core.connection,
  };
}
