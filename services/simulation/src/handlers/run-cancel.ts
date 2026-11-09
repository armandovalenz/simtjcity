// `POST /runs/{runId}/cancel` (design "Lifecycle_Handlers"; Requirements 6.4 to 6.6, 18.8,
// 18.9). Order: pipeline (including `run.cancel`, and for a Scenario Runner only its own
// runs), a recorded cancel request, the conditional move to CANCELLED, then best-effort stops
// of the execution and the ECS task. A failed stop never changes the response.
import { ID_PATTERNS, type Run } from '@simtj/contracts';
import { authenticate, authorizeProject } from '../api/authz.js';
import type { RunApiDeps } from '../api/deps.js';
import { jsonResponse, type ApiEvent, type HttpResult } from '../api/http.js';
import { respond, type RequestContext } from '../api/respond.js';
import { SimulationError } from '../errors/safe-error.js';
import { loadRun } from '../lifecycle/load-run.js';
import { terminateRun } from '../lifecycle/terminate.js';
import { TERMINAL_STATUS_VALUES, isTerminalStatus } from '../lifecycle/transition.js';
import type { Ecs } from '../ports/ecs.js';
import { runCancelDeps } from '../runtime.js';
import { runKey } from '../store/items.js';

const ROUTE_KEY = 'POST /runs/{runId}/cancel';
export const CANCEL_STOP_ATTEMPTS = 3;
export const CANCEL_TASK_REASON = 'simtj:cancel';

export interface RunCancelDeps extends RunApiDeps {
  readonly ecs: Ecs;
  /** ARN of the run state machine, used to derive an execution ARN that was never stored. */
  readonly stateMachineArn: string;
  /** Injected so tests never wait; production passes a real timer. */
  readonly sleep: (milliseconds: number) => Promise<void>;
  /** Jitter source in [0, 1). */
  readonly random: () => number;
}

/** `…:stateMachine:NAME` → `…:execution:NAME:<runId>`. */
export function executionArnFor(stateMachineArn: string, runId: string): string {
  return `${stateMachineArn.replace(':stateMachine:', ':execution:')}:${runId}`;
}

const BASE_DELAY_MS = 100;

async function withRetries(
  deps: Pick<RunCancelDeps, 'sleep' | 'random' | 'log'>,
  step: string,
  ids: { runId: string; correlationId: string },
  action: () => Promise<void>,
): Promise<void> {
  for (let attempt = 0; attempt < CANCEL_STOP_ATTEMPTS; attempt++) {
    try {
      await action();
      return;
    } catch {
      if (attempt === CANCEL_STOP_ATTEMPTS - 1) {
        deps.log.warn('CANCEL_STOP_FAILED', {
          ...ids,
          step,
          failureCategory: 'STOP_RETRIES_EXHAUSTED',
        });
        return;
      }
      await deps.sleep(BASE_DELAY_MS * 2 ** attempt * (0.5 + deps.random()));
    }
  }
}

async function cancelRun(deps: RunCancelDeps, ctx: RequestContext): Promise<HttpResult> {
  const { event, correlationId, requestId, routeKey } = ctx;
  const args = { endpoint: ROUTE_KEY as typeof ROUTE_KEY, routeKey, requestId, correlationId };
  const caller = authenticate(deps.log, args, event.requestContext?.authorizer?.jwt?.claims);
  const runId = event.pathParameters?.['runId'];
  if (runId === undefined || !ID_PATTERNS.run.test(runId)) {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      {
        path: '/pathParameters/runId',
        code: 'INVALID_FORMAT',
        message: 'This value is not valid.',
      },
    ]);
  }
  const run = await loadRun(deps.db, runId);
  await authorizeProject(deps.db, deps.log, {
    ...args,
    caller,
    projectId: run.projectId,
    isRunCreator: run.createdBy === caller.sub,
  });

  // 6.5: already finished, nothing to do.
  if (isTerminalStatus(run.status)) return jsonResponse(200, run, correlationId);

  // Record the request first, so the reconciler can tell CANCELLED from FAILED (6.11). The
  // write requires a Non_Terminal_Status; losing that race means the run just finished.
  const recorded = await deps.db.updateItem({
    key: runKey(runId),
    set: { cancelRequestedAt: deps.clock.nowIso() },
    ifNotIn: { attribute: 'status', values: TERMINAL_STATUS_VALUES },
  });
  if (!recorded.ok) return jsonResponse(200, await loadRun(deps.db, runId), correlationId);

  const outcome = await terminateRun(
    { db: deps.db, clock: deps.clock, events: deps.events, log: deps.log },
    run,
    'CANCELLED',
    undefined,
  );
  if (outcome.kind === 'REJECTED') {
    // Terminal elsewhere: report the run as it is (6.5). Still moving: retry later.
    if (isTerminalStatus(outcome.stored)) {
      return jsonResponse(200, await loadRun(deps.db, runId), correlationId);
    }
    throw new SimulationError('SERVICE_UNAVAILABLE', 'UNAVAILABLE');
  }
  const cancelled: Run = outcome.run;
  const ids = { runId, correlationId: cancelled.correlationId };

  // 6.4: stop the execution, then the task. Neither can change the answer.
  await withRetries(deps, 'stopExecution', ids, () =>
    deps.sfn.stopExecution({
      executionArn: cancelled.executionArn ?? executionArnFor(deps.stateMachineArn, runId),
      cause: CANCEL_TASK_REASON,
    }),
  );
  const taskArn = cancelled.ecsTaskArn;
  if (taskArn !== undefined) {
    await withRetries(deps, 'stopTask', ids, () =>
      deps.ecs.stopTask({ taskArn, reason: CANCEL_TASK_REASON }),
    );
  }
  deps.log.info('RUN_CANCELLED', {
    requestId,
    correlationId,
    projectId: cancelled.projectId,
    runId,
  });
  return jsonResponse(202, await loadRun(deps.db, runId), correlationId);
}

export function runCancel(deps: RunCancelDeps, event: ApiEvent): Promise<HttpResult> {
  return respond(deps.log, event, ROUTE_KEY, (ctx) => cancelRun(deps, ctx));
}

/** Lambda entry point (`run-cancel`). */
export const handler = (event: ApiEvent): Promise<HttpResult> => runCancel(runCancelDeps(), event);
