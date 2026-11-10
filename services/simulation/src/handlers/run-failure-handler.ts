// `run-failure-handler` (design "Lifecycle_Handlers"; Requirements 6.9, 6.12, 17.1). The
// catch target of every state of the run state machine. It receives `$.error { Error, Cause }`
// and moves a non-terminal run to FAILED (or CANCELLED when a cancel was requested). It can
// never write SUCCEEDED, and it never sets `resultManifestS3Key`.
import type { FailureCategory, ErrorCode, RunStatus } from '@simtj/contracts';
import type { Prices } from '../api/limits.js';
import { runFailureHandlerDeps } from '../runtime.js';
import {
  DEFAULT_CODE_BY_CATEGORY,
  DEFAULT_MESSAGE_BY_CATEGORY,
  readTaskStop,
} from '../finalize/exit-codes.js';
import { computeMeasurements, emitMeasurements } from '../finalize/measurements.js';
import { loadRun } from '../lifecycle/load-run.js';
import { parseStateInput } from '../lifecycle/state-input.js';
import { terminateRun } from '../lifecycle/terminate.js';
import { isTerminalStatus, type TransitionDeps } from '../lifecycle/transition.js';
import type { Ecs } from '../ports/ecs.js';
import type { Metrics } from '../ports/metrics.js';

export interface RunFailureHandlerDeps extends TransitionDeps {
  readonly ecs: Ecs;
  readonly metrics: Metrics;
  readonly prices: { getPrices(): Promise<Prices> };
  readonly environment: string;
}

export interface FailureHandlerOutput {
  readonly failure: { readonly status: RunStatus };
}

/** The Step Functions error name of the failed state; free text never selects a category. */
function errorName(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const error = (raw as Record<string, unknown>)['error'];
  if (typeof error !== 'object' || error === null) return undefined;
  const name = (error as Record<string, unknown>)['Error'];
  return typeof name === 'string' && name.length <= 128 ? name : undefined;
}

export const STOP_TASK_REASON = 'simtj:timeout';

export async function runFailureHandler(
  deps: RunFailureHandlerDeps,
  rawInput: unknown,
): Promise<FailureHandlerOutput> {
  const state = parseStateInput(rawInput);
  const ids = {
    runId: state.runId,
    projectId: state.projectId,
    correlationId: state.correlationId,
  };
  const run = await loadRun(deps.db, state.runId);
  if (isTerminalStatus(run.status)) {
    deps.log.info('ALREADY_TERMINAL', { ...ids, status: run.status });
    return { failure: { status: run.status } };
  }
  const name = errorName(rawInput);
  const category: FailureCategory = name === 'States.Timeout' ? 'TIMEOUT' : 'INFRASTRUCTURE_ERROR';

  // 6.9: a task that outlived its step timeout is stopped. A failed stop is logged and does
  // not keep the run from reaching a terminal status.
  if (name === 'States.Timeout' && run.ecsTaskArn !== undefined) {
    try {
      await deps.ecs.stopTask({ taskArn: run.ecsTaskArn, reason: STOP_TASK_REASON });
    } catch {
      deps.log.warn('STOP_TASK_FAILED', { ...ids, failureCategory: 'ECS_STOP' });
    }
  }

  // Measurements are recorded when the state input carries the task description.
  let prices: Prices = {};
  try {
    prices = await deps.prices.getPrices();
  } catch {
    deps.log.warn('PRICE_UNAVAILABLE', ids);
  }
  const measured = computeMeasurements(readTaskStop(rawInput), run.createdAt, prices).measurements;
  if (measured !== undefined) emitMeasurements(deps.metrics, deps.environment, measured);
  const withMeasurements = measured === undefined ? {} : { measurements: measured };

  // A recorded cancel request wins over a failure: the user's intent decides.
  if (run.cancelRequestedAt !== undefined) {
    const out = await terminateRun(deps, run, 'CANCELLED', withMeasurements, state.correlationId);
    return { failure: { status: out.kind === 'REJECTED' ? out.stored : 'CANCELLED' } };
  }
  const code: ErrorCode =
    DEFAULT_CODE_BY_CATEGORY[category === 'TIMEOUT' ? 'TIMEOUT' : 'INFRASTRUCTURE_ERROR'];
  const out = await terminateRun(
    deps,
    run,
    'FAILED',
    {
      failure: {
        category,
        code,
        message:
          DEFAULT_MESSAGE_BY_CATEGORY[category === 'TIMEOUT' ? 'TIMEOUT' : 'INFRASTRUCTURE_ERROR'],
      },
      ...withMeasurements,
    },
    state.correlationId,
  );
  deps.log.info('RUN_FAILED', { ...ids, failureCategory: category });
  return { failure: { status: out.kind === 'REJECTED' ? out.stored : 'FAILED' } };
}

/** Lambda entry point (`run-failure-handler`). */
export const handler = (event: unknown): Promise<FailureHandlerOutput> =>
  runFailureHandler(runFailureHandlerDeps(), event);
