import type { PlanningGoal, PlanningLocale, Role, RunStatus } from '@simtj/contracts';

/**
 * The stage of a scenario as the server derives it (spin-agent-delegation requirement 14).
 * Computed from runs and reports on every delegation, never stored. `UNKNOWN` means the
 * data could not be read, and a delegation is then refused rather than guessed.
 */
export const SCENARIO_STAGES = [
  'NO_RUN',
  'RUN_IN_PROGRESS',
  'ONE_COMPLETED_RUN',
  'COMPARABLE_RUNS',
  'REPORT_EXISTS',
  'UNKNOWN',
] as const;
export type ScenarioStage = (typeof SCENARIO_STAGES)[number];

/** The few run fields the stage check reads. */
export interface DelegationRun {
  readonly runId: string;
  readonly status: RunStatus;
  readonly scenarioVersionId: string;
  readonly networkRevisionId: string;
}

/** A run with the scenario it belongs to, for the code that stores recommendations. */
export interface DelegationScenarioRun extends DelegationRun {
  readonly scenarioId: string;
}

export interface CreatePlanningDelegation {
  /** Derived from the turn, so a retry names the same request. */
  readonly requestId: string;
  readonly projectId: string;
  readonly callerSub: string;
  readonly scenarioId: string;
  readonly areaId: string;
  readonly scenarioVersionId: string;
  readonly goal: PlanningGoal;
  readonly locale: PlanningLocale;
  readonly note?: string;
  /** The request a stored recommendation came from; set only for a plan made from one. */
  readonly sourceRequestId?: string;
  readonly correlationId: string;
  /** The caller's role and bearer token, forwarded to the request code that acts as the caller. */
  readonly callerRole: Role;
  readonly accessToken: string;
}

export interface CreateEvaluationDelegation {
  readonly requestId: string;
  readonly projectId: string;
  readonly callerSub: string;
  readonly comparisonId?: string;
  readonly baselineRunId?: string;
  readonly comparisonRunIds?: readonly string[];
  readonly goal?: PlanningGoal;
  readonly locale: PlanningLocale;
  readonly correlationId: string;
  readonly callerRole: Role;
  readonly accessToken: string;
}

/** `created` is false when `requestId` already named a request (an idempotent replay). */
export interface CreatedDelegationRequest {
  readonly requestId: string;
  readonly created: boolean;
}

/** Why a gateway could not create a request. The domain maps each to one refusal. */
export const DELEGATION_GATEWAY_FAILURES = [
  'RATE_LIMITED',
  'NOT_ALLOWED',
  'INVALID',
  'UNAVAILABLE',
] as const;
export type DelegationGatewayFailure = (typeof DELEGATION_GATEWAY_FAILURES)[number];

/** Thrown by a gateway. It carries a kind only, never a message from the request code. */
export class DelegationGatewayError extends Error {
  override readonly name = 'DelegationGatewayError';
  constructor(readonly kind: DelegationGatewayFailure) {
    super(kind);
  }
}

/** The caller a delegated request is read as. The token is forwarded and never stored. */
export interface DelegationReadCaller {
  readonly sub: string;
  readonly role: Role;
  readonly accessToken: string;
  readonly correlationId: string;
}

/**
 * What the Helper_API needs from the planning and evaluation request code. It creates
 * requests in-process, as the caller, and never over the network from the browser. The
 * reads feed the server-side stage check. Tests use `FakeHelperDelegationGateway`.
 * Reads return only records of `projectId`; an unknown id is simply absent.
 */
export interface HelperDelegationGateway {
  /**
   * True when the request code of this gateway already counts the planning request against
   * the daily AI limit, so the domain must not count it a second time. Absent or false
   * means the domain counts it (in-process creation, and the fake).
   */
  readonly enforcesDailyLimit?: boolean;
  /** Every run of the scenario, any status. */
  listScenarioRuns(projectId: string, scenarioId: string): Promise<readonly DelegationRun[]>;
  /** The runs found in the project among `runIds`. */
  getRuns(projectId: string, runIds: readonly string[]): Promise<readonly DelegationScenarioRun[]>;
  /** The run ids of a comparison, or null when it does not exist in the project. */
  getComparisonRunIds(projectId: string, comparisonId: string): Promise<readonly string[] | null>;
  /** True when an evaluation report already exists for exactly this set of runs. */
  hasEvaluationReport(projectId: string, runIds: readonly string[]): Promise<boolean>;
  createPlanningRequest(input: CreatePlanningDelegation): Promise<CreatedDelegationRequest>;
  createEvaluationRequest(input: CreateEvaluationDelegation): Promise<CreatedDelegationRequest>;
  /**
   * The polling view of a planning or evaluation request, as the request code returns it to
   * the caller, or null when the request is not in the project. The caller validates it
   * against `PlanningRequestView` or `EvaluationRequestView`.
   */
  readRequestView(
    projectId: string,
    target: 'planning' | 'evaluation',
    requestId: string,
    caller: DelegationReadCaller,
  ): Promise<unknown>;
}
