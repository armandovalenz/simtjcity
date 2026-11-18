// Job failure handling (G-03; design "Job failure handlers", GP-15). A Step
// Functions Catch hands over `{ projectId, correlationId, jobId, inputKey,
// error: { Error, Cause } }`. The handler validates the identifiers, makes one
// guarded `UpdateItem` that can only move a non-terminal item to FAILED, and
// treats a failed guard as "the job already recorded its outcome".
import { ERROR_CODE_TABLE, ID_PATTERNS, UUID_PATTERN, type ErrorCode } from '@simtj/contracts';
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';
import { demandBuildUpdates, studyAreaUpdates } from '../store/queries.js';
import { failDefaultDemandOfBuild } from './default-demand.js';

export type JobKind = 'networkPrep' | 'demandBuild';

export interface JobFailurePlan {
  readonly code: string;
  readonly retryable?: boolean;
  readonly reasons?: [];
}

export interface CaughtError {
  readonly Error: string;
  readonly Cause?: string;
}

/** ECS names (or stopped reasons) that mean the task never started. */
const START_FAILURE_NAMES: ReadonlySet<string> = new Set([
  'CannotPullContainerError',
  'ResourceInitializationError',
  'CannotCreateContainerError',
  'CannotStartContainerError',
  'ECS.AmazonECSException',
]);
const START_FAILURE_CAUSE =
  /CannotPullContainerError|ResourceInitializationError|CannotCreateContainerError|CannotStartContainerError|RESOURCE:(CPU|MEMORY)|capacity/i;

function isStartFailure(error: CaughtError): boolean {
  if (error.Error.startsWith('ECS.') || START_FAILURE_NAMES.has(error.Error)) return true;
  return typeof error.Cause === 'string' && START_FAILURE_CAUSE.test(error.Cause);
}

/**
 * Maps a Catch error to the failure code of the Error Handling tables.
 * `States.Timeout` wins; then a start failure; then `States.*` and anything
 * unknown fall to the generic code. The `Cause` text is only inspected, never
 * stored or logged (it can hold task ARNs and container output).
 */
export function planJobFailure(kind: JobKind, error: CaughtError): JobFailurePlan {
  if (kind === 'networkPrep') {
    if (error.Error === 'States.Timeout') return { code: 'PREPARATION_TIMEOUT', reasons: [] };
    if (isStartFailure(error)) return { code: 'PREPARATION_START_FAILED', reasons: [] };
    return { code: 'PREPARATION_TASK_FAILED', reasons: [] };
  }
  const code: ErrorCode =
    error.Error === 'States.Timeout'
      ? 'DEMAND_BUILD_TIMEOUT'
      : isStartFailure(error)
        ? 'SERVICE_UNAVAILABLE'
        : 'INTERNAL_ERROR';
  return { code, retryable: ERROR_CODE_TABLE[code].retryable };
}

const DEMAND_BUILD_MESSAGES: Readonly<Record<string, string>> = {
  DEMAND_BUILD_TIMEOUT: 'The demand build timed out.',
  SERVICE_UNAVAILABLE: 'The demand build could not be started.',
  INTERNAL_ERROR: 'The demand build failed.',
};

export type JobFailureOutcome = 'FAILED_RECORDED' | 'ALREADY_TERMINAL' | 'INVALID_PAYLOAD';

export interface JobFailureResult {
  readonly outcome: JobFailureOutcome;
  readonly code?: string;
}

/** Parses the Catch payload; `null` when any identifier is malformed. */
export function parseCatchPayload(
  kind: JobKind,
  payload: unknown,
): {
  projectId: string;
  jobId: string;
  correlationId: string | undefined;
  error: CaughtError;
} | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  const jobPattern = kind === 'networkPrep' ? ID_PATTERNS.area : ID_PATTERNS.dbuild;
  const projectId = p['projectId'];
  const jobId = p['jobId'];
  if (typeof projectId !== 'string' || !ID_PATTERNS.prj.test(projectId)) return null;
  if (typeof jobId !== 'string' || !jobPattern.test(jobId)) return null;
  const correlationId =
    typeof p['correlationId'] === 'string' && UUID_PATTERN.test(p['correlationId'])
      ? p['correlationId']
      : undefined;
  const raw = p['error'];
  const errorName =
    typeof raw === 'object' &&
    raw !== null &&
    typeof (raw as Record<string, unknown>)['Error'] === 'string'
      ? ((raw as Record<string, unknown>)['Error'] as string)
      : 'UNKNOWN';
  const cause =
    typeof raw === 'object' &&
    raw !== null &&
    typeof (raw as Record<string, unknown>)['Cause'] === 'string'
      ? ((raw as Record<string, unknown>)['Cause'] as string)
      : undefined;
  return {
    projectId,
    jobId,
    correlationId,
    error: cause === undefined ? { Error: errorName } : { Error: errorName, Cause: cause },
  };
}

/**
 * Records a crashed or timed out job. One guarded `UpdateItem`; a failed guard
 * (the item is READY, FAILED or missing) is success with `ALREADY_TERMINAL`, so
 * Step Functions still ends the execution in `Failed` and the alarm fires.
 */
export async function recordJobFailure(
  deps: { readonly db: Db; readonly logger: Logger },
  kind: JobKind,
  payload: unknown,
): Promise<JobFailureResult> {
  const parsed = parseCatchPayload(kind, payload);
  const idField = kind === 'networkPrep' ? 'areaId' : 'demandBuildId';
  if (parsed === null) {
    deps.logger.log('error', 'job.already_terminal', {
      outcome: 'INVALID_PAYLOAD',
      errorCode: 'VALIDATION_ERROR',
    });
    return { outcome: 'INVALID_PAYLOAD' };
  }
  const plan = planJobFailure(kind, parsed.error);
  const guarded =
    kind === 'networkPrep'
      ? studyAreaUpdates.toFailed(parsed.projectId, parsed.jobId, { code: plan.code, reasons: [] })
      : demandBuildUpdates.toFailed(parsed.projectId, parsed.jobId, {
          code: plan.code as ErrorCode,
          message: DEMAND_BUILD_MESSAGES[plan.code] ?? 'The demand build failed.',
          retryable: plan.retryable ?? false,
        });
  const fields = {
    projectId: parsed.projectId,
    [idField]: parsed.jobId,
    ...(parsed.correlationId === undefined ? {} : { correlationId: parsed.correlationId }),
    errorCode: plan.code,
  };
  try {
    await deps.db.update(guarded.key, guarded.update, guarded.cond);
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    deps.logger.log('warn', 'job.already_terminal', { ...fields, outcome: 'ALREADY_TERMINAL' });
    return { outcome: 'ALREADY_TERMINAL', code: plan.code };
  }
  deps.logger.log('info', 'job.status_transition', { ...fields, outcome: 'FAILED_RECORDED' });
  if (kind === 'demandBuild') {
    // 30.11: a default build that crashed leaves `defaultDemand` FAILED, never the study area.
    try {
      await failDefaultDemandOfBuild(deps.db, parsed.projectId, parsed.jobId, {
        code: plan.code as ErrorCode,
        retryable: plan.retryable ?? false,
      });
    } catch {
      // Best effort: the Demand_Build item is the source of truth and the Catch must still end.
    }
  }
  return { outcome: 'FAILED_RECORDED', code: plan.code };
}
