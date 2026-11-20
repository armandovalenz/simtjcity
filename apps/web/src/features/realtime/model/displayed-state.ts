// Displayed_State (design "Local view types"). Lives inside the controller core; only its
// projection (`toRunStateSnapshot`) leaves the core.
import { RUN_STATUS_RANK, type Run, type RunStatus, type TelemetrySample } from '@simtj/contracts';
import type { TelemetryAssembly } from './telemetry-assembly';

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
  /** Highest sequence of the latest published sample (all parts, or the partial flushed). */
  lastTelemetrySequence: number | null;
  /**
   * The latest assembled sample (5.5, ADR-013): every vehicle of one simulation time. `part` is the
   * number of parts merged; `part < partCount` is a partial sample.
   */
  latestTelemetry: TelemetrySample | null;
  /** Parts of the sample being assembled; never leaves the core. */
  telemetryAssembly: TelemetryAssembly | null;
  /** Samples published incomplete because the next sample started first. */
  partialSamples: number;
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
    telemetryAssembly: null,
    partialSamples: 0,
    lastEventAt: null,
    warnings: [],
    warningsTruncated: false,
    lastCompletedStatus: null,
    authoritativeRun: null,
  };
}
