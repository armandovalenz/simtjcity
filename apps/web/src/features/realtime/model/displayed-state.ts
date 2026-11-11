// Displayed_State (design "Local view types"). Lives inside the controller core; only its
// projection (`toRunStateSnapshot`) leaves the core.
import { RUN_STATUS_RANK, type Run, type RunStatus, type TelemetrySample } from '@simtj/contracts';

/** Lifecycle_Rank of each status. X-02 landed in `@simtj/contracts`, so no local copy is kept. */
export const LIFECYCLE_RANK = RUN_STATUS_RANK;

export const MAX_DISPLAYED_WARNINGS = 100;

/** Rank 6: SUCCEEDED, FAILED and CANCELLED. */
export const isTerminalStatus = (status: RunStatus | null): boolean =>
  status !== null && LIFECYCLE_RANK[status] === 6;

export interface DisplayedWarning {
  sequence: number;
  code: string;
  message: string;
}

export interface DisplayedState {
  runId: string;
  projectId: string;
  status: RunStatus | null;
  progressPercent: number | null;
  /** State-bearing Events_Topic types only (RT-6). */
  lastEventsSequence: number | null;
  lastTelemetrySequence: number | null;
  /** One sample per run (5.5). */
  latestTelemetry: TelemetrySample | null;
  /** Monotonic ms of the last applied Events_Topic event; `null` until one is applied. */
  lastEventAt: number | null;
  /** Distinct sequences, ascending, at most `MAX_DISPLAYED_WARNINGS` (3.8, 3.9). */
  warnings: readonly DisplayedWarning[];
  /** Set once `REALTIME_WARNINGS_TRUNCATED` has been reported for this run. */
  warningsTruncated: boolean;
  lastCompletedStatus: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | null;
  authoritativeRun: Run | null;
}

export function initialDisplayedState(runId: string, projectId: string): DisplayedState {
  return {
    runId,
    projectId,
    status: null,
    progressPercent: null,
    lastEventsSequence: null,
    lastTelemetrySequence: null,
    latestTelemetry: null,
    lastEventAt: null,
    warnings: [],
    warningsTruncated: false,
    lastCompletedStatus: null,
    authoritativeRun: null,
  };
}
