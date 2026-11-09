// Transition_Function (design "Transition_Function"; Requirements 4.1, 4.3, 6.6, 8.1-8.4,
// 8.7). The only code that changes `Run.status`. Every write is conditional on the stored
// status. A terminal write also decrements the environment-wide active-run counter in the
// same transaction, so a run ends in exactly one terminal status with exactly one
// decrement. The Python mirror in `simtj_runner.transition` reads the same cases from
// `fixtures/transition-cases.json`.
import {
  TERMINAL_RUN_STATUSES,
  isAllowedTransition,
  type Run,
  type RunStatus,
  type TerminalRunStatus,
} from '@simtj/contracts';
import { SimulationError, sanitizeFailureMessage } from '../errors/safe-error.js';
import type { Clock } from '../ports/clock.js';
import type { Db, DbItem, DbKey } from '../ports/db.js';
import type { EventPublisherPort } from '../ports/event-publisher.js';
import type { Logger } from '../ports/logger.js';
import { activeRunsKey, runFromItem, runKey } from '../store/items.js';
import { buildCompletedEvent, buildStageEvent, publishSafely } from './events.js';

export type { TerminalRunStatus };

type SettableField =
  | 'executionArn'
  | 'ecsTaskArn'
  | 'resultManifestS3Key'
  | 'runFingerprint'
  | 'failure'
  | 'measurements';

export interface TransitionRequest {
  readonly runId: string;
  readonly from: RunStatus;
  readonly to: RunStatus;
  readonly correlationId: string;
  readonly set?: Readonly<Partial<Pick<Run, SettableField>>>;
}

export interface TransitionPlan {
  readonly update: {
    readonly key: DbKey;
    readonly set: Readonly<Record<string, unknown>>;
    readonly condition: { readonly status: RunStatus };
  };
  /** True iff `to` is terminal: the same transaction adds -1 to `ACTIVE_RUNS`. */
  readonly decrementActive: boolean;
}

export type PlanResult =
  | { readonly ok: true; readonly plan: TransitionPlan }
  | { readonly ok: false; readonly reason: 'NOT_IN_TABLE' | 'FIELD_NOT_ALLOWED' };

export type TransitionClassification = 'ALREADY_APPLIED' | 'REJECTED';

export type TransitionOutcome =
  | { readonly kind: 'APPLIED'; readonly run: Run }
  | { readonly kind: 'ALREADY_APPLIED'; readonly run: Run }
  | { readonly kind: 'REJECTED'; readonly stored: RunStatus };

/** The terminal statuses as plain strings, for `ifNotIn` conditions. */
export const TERMINAL_STATUS_VALUES: readonly string[] = TERMINAL_RUN_STATUSES;
export const isTerminalStatus = (status: RunStatus): status is TerminalRunStatus =>
  (TERMINAL_RUN_STATUSES as readonly string[]).includes(status);

/** Which `set` fields may accompany a target status (RF-07). */
function allowedFields(to: RunStatus): ReadonlySet<string> {
  const allowed = new Set<string>(['executionArn', 'ecsTaskArn']);
  if (to === 'SUCCEEDED') {
    allowed.add('resultManifestS3Key');
    allowed.add('runFingerprint');
  }
  if (to === 'FAILED') allowed.add('failure');
  if (isTerminalStatus(to)) allowed.add('measurements');
  return allowed;
}

/** Pure. Rejects a pair outside RUN_TRANSITIONS and any field that does not fit the target. */
export function planTransition(req: TransitionRequest, nowIso: string): PlanResult {
  if (!isAllowedTransition(req.from, req.to)) return { ok: false, reason: 'NOT_IN_TABLE' };
  const allowed = allowedFields(req.to);
  const set: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(req.set ?? {})) {
    if (value === undefined) continue;
    if (!allowed.has(name)) return { ok: false, reason: 'FIELD_NOT_ALLOWED' };
    set[name] = value;
  }
  set['status'] = req.to;
  set['updatedAt'] = nowIso;
  return {
    ok: true,
    plan: {
      update: { key: runKey(req.runId), set, condition: { status: req.from } },
      decrementActive: isTerminalStatus(req.to),
    },
  };
}

/** After a failed condition: the target status already stored means a repeat (8.3). */
export function classifyConditionFailure(
  stored: RunStatus,
  req: TransitionRequest,
): TransitionClassification {
  return stored === req.to ? 'ALREADY_APPLIED' : 'REJECTED';
}

export interface TransitionDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly events: EventPublisherPort;
  readonly log: Logger;
}

function withSanitizedFailure(req: TransitionRequest): TransitionRequest {
  const failure = req.set?.failure;
  if (failure === undefined) return req;
  return {
    ...req,
    set: { ...req.set, failure: { ...failure, message: sanitizeFailureMessage(failure.message) } },
  };
}

async function readStored(db: Db, runId: string): Promise<{ item: DbItem; status: RunStatus }> {
  const item = await db.getItem(runKey(runId), { consistent: true });
  if (item === undefined) throw new SimulationError('NOT_FOUND', 'NOT_FOUND');
  return { item, status: runFromItem(item).status };
}

export async function transition(
  deps: TransitionDeps,
  request: TransitionRequest,
): Promise<TransitionOutcome> {
  const req = withSanitizedFailure(request);
  const planned = planTransition(req, deps.clock.nowIso());

  const settle = (stored: { item: DbItem; status: RunStatus }): TransitionOutcome => {
    if (classifyConditionFailure(stored.status, req) === 'ALREADY_APPLIED') {
      return { kind: 'ALREADY_APPLIED', run: runFromItem(stored.item) };
    }
    deps.log.warn('TRANSITION_REJECTED', {
      runId: req.runId,
      fromStatus: req.from,
      toStatus: req.to,
      status: stored.status,
      correlationId: req.correlationId,
    });
    return { kind: 'REJECTED', stored: stored.status };
  };

  if (!planned.ok) return settle(await readStored(deps.db, req.runId));

  const { plan } = planned;
  const update = { key: plan.update.key, set: plan.update.set, ifEquals: plan.update.condition };
  if (plan.decrementActive) {
    const result = await deps.db.transactWrite([
      { kind: 'update', update },
      { kind: 'update', update: { key: activeRunsKey(), add: { activeRuns: -1 } } },
    ]);
    if (!result.ok) {
      // Only the run write has a condition; anything else is an infrastructure fault.
      if (result.reasons[0] !== 'CONDITION_FAILED') {
        throw new Error('terminal transition transaction was cancelled');
      }
      return settle(await readStored(deps.db, req.runId));
    }
  } else {
    const result = await deps.db.updateItem(update);
    if (!result.ok) {
      const stored =
        result.old === undefined
          ? await readStored(deps.db, req.runId)
          : { item: result.old, status: runFromItem(result.old).status };
      return settle(stored);
    }
  }

  const { item } = await readStored(deps.db, req.runId);
  const run = runFromItem(item);
  const at = String(plan.update.set['updatedAt']);
  const scope = { projectId: run.projectId };
  await publishSafely(
    deps,
    buildStageEvent({
      runId: run.runId,
      correlationId: req.correlationId,
      fromStatus: req.from,
      toStatus: req.to,
      occurredAt: at,
    }),
    scope,
  );
  if (isTerminalStatus(req.to)) {
    await publishSafely(
      deps,
      buildCompletedEvent({
        runId: run.runId,
        correlationId: req.correlationId,
        status: req.to,
        occurredAt: at,
        ...(req.set?.resultManifestS3Key === undefined
          ? {}
          : { resultManifestS3Key: req.set.resultManifestS3Key }),
        ...(req.set?.failure === undefined ? {} : { failureCategory: req.set.failure.category }),
      }),
      scope,
    );
  }
  return { kind: 'APPLIED', run };
}
