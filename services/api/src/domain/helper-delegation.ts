// Helper_Delegation (spin-agent-delegation requirements 2 to 6, 9, 10, 14; design "Helper
// API"). Spín only asks: the product agent returns a `delegateToPlanning` or
// `delegateToEvaluation` action, and this module decides whether the Helper_API starts the
// planning or evaluation request for the caller. Nothing runs before every check passes.
//
// Sequence (nothing is written before step 6):
//   1. permission: `proposal.request` (planning) or `evaluation.request` (evaluation)
//                                                  -> DELEGATION_NOT_ALLOWED
//   2. the inputs, read from the project's own data -> DELEGATION_INVALID
//        planning:   the scenario exists, the action names the request's version and it is
//                    the scenario head
//        evaluation: the comparison exists, or the runs exist in the project, are
//                    completed (`SUCCEEDED`) and the baseline is not also a comparison run
//   3. the stage check, derived from runs and reports (never from the model)
//                                                  -> DELEGATION_STAGE_INVALID
//   4. a deterministic request id from project, caller, session and idempotency key
//   5. planning only: the AI daily counter (the same `AIRATE#<sub>` item as Helper proposals)
//                                                  -> DELEGATION_RATE_LIMITED. Evaluation
//      follows A-11 and stays outside it.
//   6. the request, created in-process through the gateway. A failure, or an id that
//      already named a request (a replay), gives the counter unit back.
//   7. the `showDelegation` action and the `delegation` object of the response.
import {
  MAX_PLANNING_NOTE_LENGTH,
  authorize,
  sha256Hex,
  type HelperChatRequest,
  type HelperDelegateToEvaluationAction,
  type HelperDelegateToPlanningAction,
  type HelperDelegation,
  type HelperDelegationFailure,
  type HelperShowDelegationAction,
  type Role,
} from '@simtj/contracts';
import { ConditionFailed, type Db } from '../ports/db.js';
import {
  DelegationGatewayError,
  type CreatedDelegationRequest,
  type DelegationGatewayFailure,
  type DelegationRun,
  type HelperDelegationGateway,
  type ScenarioStage,
} from '../ports/helper-delegation.js';
import type { Logger } from '../ports/logger.js';
import type { RecommendationStore } from '../ports/recommendations.js';
import type { Clock, Params } from '../ports/services.js';
import type { Condition } from '../ports/types.js';
import { aiRateCounterKey, fromItem, scenarioKey, scenarioVersionKey } from '../store/items.js';
import { COUNTER_TTL_SECONDS, utcDay } from './helper-proposals.js';
import { truncateAtSentence } from './recommendations.js';

export interface HelperDelegationDeps {
  readonly db: Db;
  readonly params: Params;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly gateway: HelperDelegationGateway;
  /** Needed only to start a plan from a stored recommendation; without it that is unavailable. */
  readonly recommendations?: RecommendationStore;
}

export type HelperDelegationAction =
  HelperDelegateToPlanningAction | HelperDelegateToEvaluationAction;

export interface HelperDelegationInput {
  readonly projectId: string;
  readonly sub: string;
  readonly role: Role;
  readonly request: HelperChatRequest;
  readonly action: HelperDelegationAction;
  readonly correlationId: string;
  /** The Helper request id, for the log lines. */
  readonly requestId: string;
  /** The caller's bearer token, forwarded to the request code. Never stored or logged. */
  readonly accessToken: string;
}

export type HelperDelegationOutcome =
  | {
      readonly kind: 'STARTED';
      readonly action: HelperShowDelegationAction;
      readonly delegation: HelperDelegation;
    }
  | { readonly kind: 'REFUSED'; readonly failure: HelperDelegationFailure };

/** Thrown inside the module to stop with a refusal. Never leaves it. */
class Refusal extends Error {
  override readonly name = 'Refusal';
  constructor(
    readonly failure: HelperDelegationFailure,
    readonly stage?: ScenarioStage,
    /** A finer log category than the failure key, for example `STALE_RECOMMENDATION`. */
    readonly category?: string,
  ) {
    super(failure);
  }
}

/** What each way a gateway can fail means for the user. */
const GATEWAY_REFUSALS: Readonly<Record<DelegationGatewayFailure, HelperDelegationFailure>> = {
  RATE_LIMITED: 'DELEGATION_RATE_LIMITED',
  NOT_ALLOWED: 'DELEGATION_NOT_ALLOWED',
  INVALID: 'DELEGATION_INVALID',
  UNAVAILABLE: 'DELEGATION_UNAVAILABLE',
};

const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);

/** The stages each target accepts (requirement 14). Everything else is refused. */
export const STAGES_ALLOWED: Readonly<
  Record<'planning' | 'evaluation', ReadonlySet<ScenarioStage>>
> = Object.freeze({
  planning: new Set<ScenarioStage>([
    'NO_RUN',
    'ONE_COMPLETED_RUN',
    'COMPARABLE_RUNS',
    'REPORT_EXISTS',
  ]),
  evaluation: new Set<ScenarioStage>(['COMPARABLE_RUNS']),
});

/** The `req-` id of one turn's delegation: a hash, so a retry derives the same one. */
export function deriveDelegationRequestId(args: {
  readonly projectId: string;
  readonly sub: string;
  readonly sessionId: string;
  readonly idempotencyKey: string;
}): string {
  const digest = sha256Hex(
    ['delegation', args.projectId, args.sub, args.sessionId, args.idempotencyKey].join('\n'),
  );
  return `req-${digest.slice(0, 40)}`;
}

/**
 * Derives the stage of a scenario version from its runs. `runs` are every run of the
 * scenario. Comparable runs are completed runs on the version's network revision, and a run
 * on another network revision never makes two runs comparable.
 */
export function deriveScenarioStage(args: {
  readonly runs: readonly DelegationRun[];
  readonly scenarioVersionId: string;
  readonly networkRevisionId: string;
}): { readonly stage: ScenarioStage; readonly comparableRunIds: readonly string[] } {
  const active = args.runs.filter((run) => run.scenarioVersionId === args.scenarioVersionId);
  if (active.some((run) => !TERMINAL.has(run.status))) {
    return { stage: 'RUN_IN_PROGRESS', comparableRunIds: [] };
  }
  if (!active.some((run) => run.status === 'SUCCEEDED')) {
    return { stage: 'NO_RUN', comparableRunIds: [] };
  }
  const comparable = args.runs
    .filter((run) => run.status === 'SUCCEEDED' && run.networkRevisionId === args.networkRevisionId)
    .map((run) => run.runId);
  return {
    stage: comparable.length >= 2 ? 'COMPARABLE_RUNS' : 'ONE_COMPLETED_RUN',
    comparableRunIds: comparable,
  };
}

/**
 * Starts a delegation. Never throws: an unexpected failure is `DELEGATION_UNAVAILABLE` and
 * is logged by category only (no goal text, no note, no AWS detail).
 */
export async function startHelperDelegation(
  deps: HelperDelegationDeps,
  input: HelperDelegationInput,
): Promise<HelperDelegationOutcome> {
  const target = input.action.type === 'delegateToPlanning' ? 'planning' : 'evaluation';
  const fields = {
    requestId: input.requestId,
    correlationId: input.correlationId,
    projectId: input.projectId,
    delegationTarget: target,
  };
  try {
    const outcome = await start(deps, input, target);
    deps.logger.log('info', 'helper_delegation.requested', {
      ...fields,
      delegationRequestId: outcome.delegation.requestId,
      ...(outcome.stage === undefined ? {} : { scenarioStage: outcome.stage }),
      ...(outcome.recommendationId === undefined
        ? {}
        : { recommendationId: outcome.recommendationId }),
      ...(outcome.sourceRequestId === undefined
        ? {}
        : { sourceRequestId: outcome.sourceRequestId }),
    });
    return { kind: 'STARTED', action: outcome.action, delegation: outcome.delegation };
  } catch (error) {
    const refusal =
      error instanceof Refusal
        ? error
        : new Refusal(
            error instanceof DelegationGatewayError
              ? GATEWAY_REFUSALS[error.kind]
              : 'DELEGATION_UNAVAILABLE',
          );
    deps.logger.log('warn', 'helper_delegation.failed', {
      ...fields,
      failureCategory: refusal.category ?? refusal.failure.replace(/^DELEGATION_/, ''),
      ...(refusal.stage === undefined ? {} : { scenarioStage: refusal.stage }),
    });
    return { kind: 'REFUSED', failure: refusal.failure };
  }
}

interface Started {
  readonly action: HelperShowDelegationAction;
  readonly delegation: HelperDelegation;
  readonly stage?: ScenarioStage;
  readonly recommendationId?: string;
  readonly sourceRequestId?: string;
}

async function start(
  deps: HelperDelegationDeps,
  input: HelperDelegationInput,
  target: 'planning' | 'evaluation',
): Promise<Started> {
  // 1. Permission. Project membership was decided by the pipeline.
  const allowed = authorize({
    role: input.role,
    permission: target === 'planning' ? 'proposal.request' : 'evaluation.request',
    isProjectMember: true,
    isRunCreator: false,
  });
  if (!allowed.allowed) throw new Refusal('DELEGATION_NOT_ALLOWED');
  const requestId = deriveDelegationRequestId({
    projectId: input.projectId,
    sub: input.sub,
    sessionId: input.request.sessionId,
    idempotencyKey: input.request.idempotencyKey,
  });
  return input.action.type === 'delegateToPlanning'
    ? startPlanning(deps, input, input.action, requestId)
    : startEvaluation(deps, input, input.action, requestId);
}

interface Scope {
  readonly scenarioId: string;
  readonly areaId: string;
  readonly scenarioVersionId: string;
  readonly networkRevisionId: string;
}

/** The scenario the chat turn is about, read consistently; null when the turn names none. */
async function readScope(
  deps: HelperDelegationDeps,
  input: HelperDelegationInput,
): Promise<Scope | null> {
  const { scenarioId, scenarioVersionId } = input.request;
  if (scenarioId === undefined || scenarioVersionId === undefined) return null;
  const item = await deps.db.get(scenarioKey(input.projectId, scenarioId), { consistent: true });
  if (item === null) throw new Refusal('DELEGATION_INVALID');
  const scenario = fromItem('Scenario', item);
  if (
    scenario.headVersionId !== scenarioVersionId ||
    (input.request.networkRevisionId !== undefined &&
      input.request.networkRevisionId !== scenario.networkRevisionId)
  ) {
    throw new Refusal('DELEGATION_INVALID');
  }
  const version = await deps.db.get(scenarioVersionKey(scenarioId, scenarioVersionId), {
    consistent: true,
  });
  if (version === null) throw new Refusal('DELEGATION_INVALID');
  return {
    scenarioId,
    areaId: scenario.areaId,
    scenarioVersionId,
    networkRevisionId: scenario.networkRevisionId,
  };
}

/** Step 3. A read failure is `UNKNOWN`, which no target accepts. */
async function checkStage(
  deps: HelperDelegationDeps,
  projectId: string,
  target: 'planning' | 'evaluation',
  scope: Scope | null,
  evaluationRunIds: readonly string[] | undefined,
): Promise<ScenarioStage> {
  let stage: ScenarioStage;
  try {
    let reportRunIds = evaluationRunIds;
    if (scope === null) {
      stage = (evaluationRunIds?.length ?? 0) >= 2 ? 'COMPARABLE_RUNS' : 'ONE_COMPLETED_RUN';
    } else {
      const runs = await deps.gateway.listScenarioRuns(projectId, scope.scenarioId);
      const derived = deriveScenarioStage({ runs, ...scope });
      stage = derived.stage;
      reportRunIds ??= derived.comparableRunIds;
    }
    if (
      stage === 'COMPARABLE_RUNS' &&
      (await deps.gateway.hasEvaluationReport(projectId, reportRunIds ?? []))
    ) {
      stage = 'REPORT_EXISTS';
    }
  } catch {
    stage = 'UNKNOWN';
  }
  if (!STAGES_ALLOWED[target].has(stage)) throw new Refusal('DELEGATION_STAGE_INVALID', stage);
  return stage;
}

async function startPlanning(
  deps: HelperDelegationDeps,
  input: HelperDelegationInput,
  action: HelperDelegateToPlanningAction,
  requestId: string,
): Promise<Started> {
  // 2. Inputs: the version is the one the user is looking at, and it is the head.
  const scope = await readScope(deps, input);
  if (scope === null || action.scenarioVersionId !== scope.scenarioVersionId) {
    throw new Refusal('DELEGATION_INVALID');
  }
  // 2a. A plan from a stored recommendation: the record, not the model, decides the note.
  const fromRecommendation =
    action.recommendationId === undefined
      ? undefined
      : await resolveRecommendation(deps, input, scope, action.recommendationId);
  const note = fromRecommendation === undefined ? action.note : fromRecommendation.note;
  // 3. Stage.
  const stage = await checkStage(deps, input.projectId, 'planning', scope, undefined);
  // 5. The daily counter, read per request and fail closed. A gateway whose request code
  // counts the request itself is not counted twice.
  const countHere = deps.gateway.enforcesDailyLimit !== true;
  const now = deps.clock.now();
  const counter = aiRateCounterKey(input.sub, utcDay(now));
  if (countHere) {
    const limit = await readDailyLimit(deps.params);
    const belowLimit: Condition = {
      kind: 'or',
      conditions: [
        { kind: 'attributeNotExists', attribute: 'requestCount' },
        { kind: 'lessThan', attribute: 'requestCount', value: limit },
      ],
    };
    try {
      await deps.db.update(
        counter,
        {
          set: { expiresAt: Math.floor(now.getTime() / 1000) + COUNTER_TTL_SECONDS },
          add: { requestCount: 1 },
        },
        belowLimit,
      );
    } catch (error) {
      throw new Refusal(
        error instanceof ConditionFailed ? 'DELEGATION_RATE_LIMITED' : 'DELEGATION_UNAVAILABLE',
      );
    }
  }
  // 6. Create the request. Anything but a new request gives the counter unit back.
  let created: CreatedDelegationRequest | undefined;
  try {
    created = await deps.gateway.createPlanningRequest({
      requestId,
      projectId: input.projectId,
      callerSub: input.sub,
      scenarioId: scope.scenarioId,
      areaId: scope.areaId,
      scenarioVersionId: scope.scenarioVersionId,
      goal: action.goal,
      locale: input.request.locale,
      ...(note === undefined ? {} : { note }),
      ...(fromRecommendation === undefined
        ? {}
        : { sourceRequestId: fromRecommendation.sourceRequestId }),
      correlationId: input.correlationId,
      callerRole: input.role,
      accessToken: input.accessToken,
    });
  } finally {
    if (countHere && created?.created !== true) await giveBack(deps, counter, now);
  }
  return {
    stage,
    ...(fromRecommendation === undefined
      ? {}
      : {
          recommendationId: fromRecommendation.recommendationId,
          sourceRequestId: fromRecommendation.sourceRequestId,
        }),
    action: { type: 'showDelegation', target: 'planning', requestId: created.requestId },
    delegation: {
      target: 'planning',
      requestId: created.requestId,
      scenarioId: scope.scenarioId,
      scenarioVersionId: scope.scenarioVersionId,
      goal: action.goal,
      ...(note === undefined ? {} : { note }),
      ...(fromRecommendation === undefined
        ? {}
        : { recommendationId: fromRecommendation.recommendationId }),
    },
  };
}

const STALE = 'STALE_RECOMMENDATION';

interface ResolvedRecommendation {
  readonly recommendationId: string;
  readonly sourceRequestId: string;
  readonly note: string;
}

/**
 * Re-reads the stored record and its source (the authority, requirement 17) and refuses a
 * stale one: the record must belong to this project and this scenario, name the version the
 * user is on (the head), and its source request must still exist, with every run an
 * evaluation source compared. The planning note is built from the stored text, cut at a
 * sentence boundary; the note the model wrote is dropped.
 */
async function resolveRecommendation(
  deps: HelperDelegationDeps,
  input: HelperDelegationInput,
  scope: Scope,
  recommendationId: string,
): Promise<ResolvedRecommendation> {
  if (deps.recommendations === undefined) throw new Refusal('DELEGATION_UNAVAILABLE');
  const record = await deps.recommendations.get(input.projectId, recommendationId);
  if (record === null)
    throw new Refusal('DELEGATION_INVALID', undefined, 'RECOMMENDATION_NOT_FOUND');
  const staleHere =
    record.scenarioId !== scope.scenarioId ||
    record.scenarioVersionId !== scope.scenarioVersionId ||
    record.recommendations.some((item) =>
      item.targets?.some((target) => target.networkRevisionId !== scope.networkRevisionId),
    );
  if (staleHere) throw new Refusal('DELEGATION_INVALID', undefined, STALE);
  const view = await deps.gateway.readRequestView(
    input.projectId,
    record.sourceAgent,
    record.sourceRequestId,
    {
      sub: input.sub,
      role: input.role,
      accessToken: input.accessToken,
      correlationId: input.correlationId,
    },
  );
  if (view === null) throw new Refusal('DELEGATION_INVALID', undefined, STALE);
  if (record.runIds.length > 0) {
    const runs = await deps.gateway.getRuns(input.projectId, record.runIds);
    if (runs.length !== record.runIds.length) {
      throw new Refusal('DELEGATION_INVALID', undefined, STALE);
    }
  }
  const text = record.recommendations.map((item) => item.text).join(' ');
  return {
    recommendationId: record.recommendationId,
    sourceRequestId: record.sourceRequestId,
    note: truncateAtSentence(text, MAX_PLANNING_NOTE_LENGTH).text,
  };
}

async function startEvaluation(
  deps: HelperDelegationDeps,
  input: HelperDelegationInput,
  action: HelperDelegateToEvaluationAction,
  requestId: string,
): Promise<Started> {
  // 2. Inputs: a comparison that exists, or runs that exist in the project and are completed.
  const runIds = await resolveEvaluationRuns(deps, input.projectId, action);
  const scope = await readScope(deps, input);
  // 3. Stage. No daily counter: evaluation follows A-11.
  const stage = await checkStage(deps, input.projectId, 'evaluation', scope, runIds);
  const created = await deps.gateway.createEvaluationRequest({
    requestId,
    projectId: input.projectId,
    callerSub: input.sub,
    ...(action.comparisonId === undefined ? {} : { comparisonId: action.comparisonId }),
    ...(action.baselineRunId === undefined ? {} : { baselineRunId: action.baselineRunId }),
    ...(action.comparisonRunIds === undefined ? {} : { comparisonRunIds: action.comparisonRunIds }),
    ...(action.goal === undefined ? {} : { goal: action.goal }),
    locale: input.request.locale,
    correlationId: input.correlationId,
    callerRole: input.role,
    accessToken: input.accessToken,
  });
  return {
    stage,
    action: { type: 'showDelegation', target: 'evaluation', requestId: created.requestId },
    delegation: {
      target: 'evaluation',
      requestId: created.requestId,
      ...(action.comparisonId === undefined ? {} : { comparisonId: action.comparisonId }),
      ...(action.baselineRunId === undefined ? {} : { baselineRunId: action.baselineRunId }),
      ...(action.comparisonRunIds === undefined
        ? {}
        : { comparisonRunIds: action.comparisonRunIds }),
      ...(action.goal === undefined ? {} : { goal: action.goal }),
    },
  };
}

/** The run ids an evaluation would read, all of them completed runs of this project. */
async function resolveEvaluationRuns(
  deps: HelperDelegationDeps,
  projectId: string,
  action: HelperDelegateToEvaluationAction,
): Promise<readonly string[]> {
  let ids: readonly string[];
  if (action.comparisonId !== undefined) {
    const found = await deps.gateway.getComparisonRunIds(projectId, action.comparisonId);
    if (found === null || found.length === 0) throw new Refusal('DELEGATION_INVALID');
    ids = found;
  } else {
    const { baselineRunId, comparisonRunIds } = action;
    if (baselineRunId === undefined || comparisonRunIds === undefined) {
      throw new Refusal('DELEGATION_INVALID');
    }
    ids = [baselineRunId, ...comparisonRunIds];
  }
  const unique = [...new Set(ids)];
  if (unique.length !== ids.length) throw new Refusal('DELEGATION_INVALID');
  const runs = await deps.gateway.getRuns(projectId, unique);
  const found = new Set(runs.map((run) => run.runId));
  if (runs.some((run) => run.status !== 'SUCCEEDED') || !unique.every((id) => found.has(id))) {
    throw new Refusal('DELEGATION_INVALID');
  }
  return unique;
}

async function readDailyLimit(params: Params): Promise<number> {
  let value: number;
  try {
    value = await params.getNumber('maxAiRequestsPerUserPerDay');
  } catch {
    throw new Refusal('DELEGATION_UNAVAILABLE');
  }
  if (!Number.isInteger(value) || value < 1) throw new Refusal('DELEGATION_UNAVAILABLE');
  return value;
}

async function giveBack(
  deps: HelperDelegationDeps,
  counter: ReturnType<typeof aiRateCounterKey>,
  now: Date,
): Promise<void> {
  try {
    await deps.db.update(counter, {
      set: { expiresAt: Math.floor(now.getTime() / 1000) + COUNTER_TTL_SECONDS },
      add: { requestCount: -1 },
    });
  } catch {
    // The counter then errs on the side of the limit; the item expires with the day.
  }
}
