// `run-reconciler` (design "Lifecycle_Handlers"; Requirement 6.11). Receives EventBridge
// `Step Functions Execution Status Change` events for FAILED, TIMED_OUT and ABORTED and makes
// sure the run is terminal too: Step Functions can end without the Failure_Handler running
// (for example an aborted execution), and DynamoDB, not Step Functions, owns the status.
import { ID_PATTERNS, type FailureCategory } from '@simtj/contracts';
import { DEFAULT_CODE_BY_CATEGORY, DEFAULT_MESSAGE_BY_CATEGORY } from '../finalize/exit-codes.js';
import { loadRun } from '../lifecycle/load-run.js';
import { terminateRun } from '../lifecycle/terminate.js';
import { isTerminalStatus, type TransitionDeps } from '../lifecycle/transition.js';
import { SimulationError } from '../errors/safe-error.js';
import { runApiDeps } from '../runtime.js';

export type ReconcileOutcome =
  | { readonly outcome: 'IGNORED' }
  | { readonly outcome: 'UNCHANGED' }
  | { readonly outcome: 'CANCELLED' | 'FAILED' };

const HANDLED_STATUSES = ['FAILED', 'TIMED_OUT', 'ABORTED'] as const;
type ExecutionStatus = (typeof HANDLED_STATUSES)[number];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export async function runReconciler(
  deps: TransitionDeps,
  event: unknown,
): Promise<ReconcileOutcome> {
  const detail = isRecord(event) ? event['detail'] : undefined;
  const name = isRecord(detail) ? detail['name'] : undefined;
  const status = isRecord(detail) ? detail['status'] : undefined;
  if (typeof name !== 'string' || !ID_PATTERNS.run.test(name)) {
    deps.log.warn('RECONCILER_BAD_NAME', { failureCategory: 'BAD_EVENT' });
    return { outcome: 'IGNORED' };
  }
  const execution = HANDLED_STATUSES.find((s) => s === status);
  if (execution === undefined) {
    deps.log.info('RECONCILER_STATUS_IGNORED', { runId: name });
    return { outcome: 'IGNORED' };
  }
  let run;
  try {
    run = await loadRun(deps.db, name);
  } catch (error) {
    if (error instanceof SimulationError && error.code === 'NOT_FOUND') {
      deps.log.warn('RECONCILER_RUN_UNKNOWN', { runId: name });
      return { outcome: 'IGNORED' };
    }
    throw error;
  }
  if (isTerminalStatus(run.status)) return { outcome: 'UNCHANGED' };
  const ids = { runId: run.runId, projectId: run.projectId, correlationId: run.correlationId };
  if (run.cancelRequestedAt !== undefined) {
    const out = await terminateRun(deps, run, 'CANCELLED', undefined);
    deps.log.info('RUN_RECONCILED', { ...ids, toStatus: 'CANCELLED' });
    return { outcome: out.kind === 'REJECTED' ? 'UNCHANGED' : 'CANCELLED' };
  }
  const category: FailureCategory = failureCategoryFor(execution);
  const mapped = category === 'TIMEOUT' ? 'TIMEOUT' : 'INFRASTRUCTURE_ERROR';
  const out = await terminateRun(deps, run, 'FAILED', {
    failure: {
      category,
      code: DEFAULT_CODE_BY_CATEGORY[mapped],
      message: DEFAULT_MESSAGE_BY_CATEGORY[mapped],
    },
  });
  deps.log.info('RUN_RECONCILED', { ...ids, toStatus: 'FAILED', failureCategory: category });
  return { outcome: out.kind === 'REJECTED' ? 'UNCHANGED' : 'FAILED' };
}

/** `TIMED_OUT` is TIMEOUT; `FAILED` and `ABORTED` are INFRASTRUCTURE_ERROR (6.11). */
export function failureCategoryFor(status: ExecutionStatus): FailureCategory {
  return status === 'TIMED_OUT' ? 'TIMEOUT' : 'INFRASTRUCTURE_ERROR';
}

/** Lambda entry point (`run-reconciler`). */
export const handler = (event: unknown): Promise<ReconcileOutcome> => {
  const { db, clock, events, log } = runApiDeps();
  return runReconciler({ db, clock, events, log }, event);
};
