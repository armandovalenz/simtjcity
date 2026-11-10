// Runner exit codes and task stop details (Requirements 2.4, 3.9, 5.2). Exit code zero is
// only the start of verification: the finalizer still checks the manifest and checksums.
import { MAX_ARN_LENGTH, type ErrorCode, type FailureCategory } from '@simtj/contracts';

export type MappedFailureCategory = Extract<
  FailureCategory,
  'INPUT_MISSING' | 'VALIDATION_FAILED' | 'SUMO_ERROR' | 'TIMEOUT' | 'INFRASTRUCTURE_ERROR'
>;
export type ExitMapping =
  | { readonly category: 'OK' }
  | { readonly category: MappedFailureCategory; readonly code: ErrorCode };

/** Default `Run.failure.code` per category (design "Runner_Exit_Code and failure mapping"). */
export const DEFAULT_CODE_BY_CATEGORY: Readonly<Record<MappedFailureCategory, ErrorCode>> =
  Object.freeze({
    INPUT_MISSING: 'INTERNAL_ERROR',
    VALIDATION_FAILED: 'VALIDATION_ERROR',
    SUMO_ERROR: 'INTERNAL_ERROR',
    TIMEOUT: 'SERVICE_UNAVAILABLE',
    INFRASTRUCTURE_ERROR: 'SERVICE_UNAVAILABLE',
  });

/** Default `Run.failure.message` per category when no runner report applies. */
export const DEFAULT_MESSAGE_BY_CATEGORY: Readonly<Record<MappedFailureCategory, string>> =
  Object.freeze({
    INPUT_MISSING: 'A required input for the run was missing.',
    VALIDATION_FAILED: 'The run inputs did not pass validation.',
    SUMO_ERROR: 'The simulation engine reported an error.',
    TIMEOUT: 'The run exceeded its time limit.',
    INFRASTRUCTURE_ERROR: 'The run could not finish because of a service problem.',
  });
const failed = (category: MappedFailureCategory): ExitMapping => ({
  category,
  code: DEFAULT_CODE_BY_CATEGORY[category],
});

/** `0` OK, `2` INPUT_MISSING, `3` VALIDATION_FAILED, `4` SUMO_ERROR, `5` TIMEOUT, `6`/null INFRASTRUCTURE_ERROR, others SUMO_ERROR. */
export function mapExitCode(exitCode: number | null): ExitMapping {
  if (exitCode === null) return failed('INFRASTRUCTURE_ERROR');
  switch (exitCode) {
    case 0:
      return { category: 'OK' };
    case 2:
      return failed('INPUT_MISSING');
    case 3:
      return failed('VALIDATION_FAILED');
    case 4:
      return failed('SUMO_ERROR');
    case 5:
      return failed('TIMEOUT');
    case 6:
      return failed('INFRASTRUCTURE_ERROR');
    default:
      return failed('SUMO_ERROR');
  }
}

/** What the state machine reports about the stopped task; every field may be absent. */
export interface TaskStop {
  readonly exitCode: number | null;
  readonly startedAt: string | null;
  readonly stoppedAt: string | null;
  readonly stoppedReason: string | null;
  readonly taskArn: string | null;
  readonly cpu: number | null;
  readonly memory: number | null;
}

const EMPTY_STOP: TaskStop = Object.freeze({
  exitCode: null,
  startedAt: null,
  stoppedAt: null,
  stoppedReason: null,
  taskArn: null,
  cpu: null,
  memory: null,
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function asTimestamp(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  // Numbers are epoch seconds (ECS API JSON) or epoch milliseconds.
  const ms = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function asInt(v: unknown): number | null {
  const n = typeof v === 'string' && /^[0-9]{1,12}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) ? n : null;
}

function asBounded(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : null;
}

/** Reads a task description in the ResultSelector shape or the ECS DescribeTasks shape. */
function readDescription(d: Record<string, unknown>): TaskStop {
  const containers = d['Containers'];
  const first = Array.isArray(containers) && isRecord(containers[0]) ? containers[0] : undefined;
  return {
    exitCode: asInt(d['exitCode'] ?? first?.['ExitCode']),
    startedAt: asTimestamp(d['startedAt'] ?? d['StartedAt']),
    stoppedAt: asTimestamp(d['stoppedAt'] ?? d['StoppedAt']),
    stoppedReason: asBounded(d['stoppedReason'] ?? d['StoppedReason'], 1024),
    taskArn: asBounded(d['taskArn'] ?? d['TaskArn'], MAX_ARN_LENGTH),
    cpu: asInt(d['cpu'] ?? d['Cpu']),
    memory: asInt(d['memory'] ?? d['Memory']),
  };
}

/**
 * Reads `$.task` (the ResultSelector output) or, when the task failed, the JSON `Cause` of
 * `$.taskFailure` (R-12). Defensive: any parse failure gives all-null fields, which the
 * finalizer maps to INFRASTRUCTURE_ERROR. A task that never ran a container
 * (`CannotPullContainerError`) has no exit code, so its `exitCode` is null.
 */
export function readTaskStop(input: unknown): TaskStop {
  if (!isRecord(input)) return EMPTY_STOP;
  const task = input['task'];
  if (isRecord(task)) return readDescription(task);
  const failure = input['taskFailure'];
  if (!isRecord(failure)) return EMPTY_STOP;
  const cause = failure['Cause'];
  if (typeof cause !== 'string') return EMPTY_STOP;
  try {
    const parsed: unknown = JSON.parse(cause);
    return isRecord(parsed) ? readDescription(parsed) : EMPTY_STOP;
  } catch {
    return EMPTY_STOP;
  }
}
