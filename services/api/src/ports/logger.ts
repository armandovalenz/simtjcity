/**
 * The fixed catalogue of log messages. A message never carries request data, so
 * a new log line needs a new entry here (18.5).
 */
export const LOG_MESSAGES = [
  'request.completed',
  'request.rejected',
  'idempotency.decision',
  'job.started',
  'job.start_failed',
  'job.status_transition',
  'job.already_terminal',
  'default_demand.job',
  'sweeper.pass',
  'deletion.pass',
  'audit.action',
  'pre_token.completed',
  'stored_contract.invalid',
  'response_contract.invalid',
  'helper_agent.failed',
  'helper_proposal.persisted',
  'helper_proposal.refused',
  'helper_proposal.decided',
  'helper_delegation.dropped',
  'helper_delegation.requested',
  'helper_delegation.failed',
  'recommendation.stored',
  'recommendation.failed',
  'recommendation.deleted',
] as const;

export type LogMessage = (typeof LOG_MESSAGES)[number];

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * The closed set of log fields (design "Logging", 18.4, 18.5). Any other key is
 * a type error and is rejected at runtime. No field holds an object, and none is
 * meant to carry a free string from the request: identifiers come from validated
 * paths, the rest are short codes.
 */
/**
 * One schema issue of a rejected agent reply. Structure only: `path` holds sanitized
 * key names and indices, `code` is a Zod issue code, `expected` and `received` are type
 * names. Never a value, a message or text from the agent.
 */
export interface ReplyIssue {
  readonly path: string;
  readonly code: string;
  readonly expected?: string;
  readonly received?: string;
}
export const REPLY_KINDS = ['object', 'array', 'string', 'other', 'invalid_json'] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];
export interface LogFields {
  readonly requestId?: string;
  readonly correlationId?: string;
  readonly routeKey?: string;
  readonly projectId?: string;
  readonly areaId?: string;
  readonly networkRevisionId?: string;
  readonly zoneSetRevisionId?: string;
  readonly demandBuildId?: string;
  readonly scenarioId?: string;
  readonly versionId?: string;
  /** Helper proposals (17.53): the scenario version a proposal was made for. */
  readonly scenarioVersionId?: string;
  readonly proposalId?: string;
  /** helper_delegation.* only: the agent a delegation targets (`planning` or `evaluation`). */
  readonly delegationTarget?: string;
  /** helper_delegation.requested only: the planning or evaluation request that was created. */
  readonly delegationRequestId?: string;
  /** helper_delegation.* only: the scenario stage the server derived. */
  readonly scenarioStage?: string;
  /** recommendation.* only: the durable record and the request it came from. */
  readonly recommendationId?: string;
  readonly sourceRequestId?: string;
  readonly candidateId?: string;
  readonly durationMs?: number;
  readonly outcome?: string;
  readonly errorCode?: string;
  readonly step?: string;
  /**
   * Cause of an unexpected 500, from `log/failure.ts` only: a category plus the
   * error constructor name, the SDK service and command, and the HTTP status.
   * Never an error message, which can hold an ARN.
   */
  readonly failureCategory?: string;
  readonly errorName?: string;
  /** helper_agent.failed only: the planning agent's own error code, from an allowlist. */
  readonly agentErrorCode?: string;
  /** helper_agent.failed only: shape diagnostics of a rejected reply (structure, never values). */
  readonly replyKind?: ReplyKind;
  readonly replyTopLevelKeys?: readonly string[];
  readonly replyIssues?: readonly ReplyIssue[];
  /** helper_proposal.refused only: validator or reference-check issue codes (codes only, at most 10). */
  readonly issueCodes?: readonly string[];
  readonly awsService?: string;
  readonly awsOperation?: string;
  readonly httpStatusCode?: number;
  readonly count?: number;
  /** Default_Demand_Job only (30.17). */
  readonly assumptionsVersion?: string;
  readonly gatewayEdgeCount?: number;
  readonly zoneCount?: number;
  /** Orphan_Sweeper only. */
  readonly ageHours?: number;
  /** Orphan_Sweeper only; rejected together with the project deletion fields. */
  readonly key?: string;
  /** Project deletion only (29.18). */
  readonly pass?: number;
  readonly deletedObjectCount?: number;
  readonly deletedItemCount?: number;
  readonly itemsWithoutProjectItemsPk?: number;
  /** Audit_Log_Entry fields (25.20): hex SHA-256 hashes, never a sub or an email. */
  readonly actorSubHash?: string;
  readonly targetSubHash?: string;
  readonly action?: string;
  readonly role?: string;
  /** Pre_Token_Trigger only (24.8): the Cognito trigger source, such as `TokenGeneration_Authentication`. */
  readonly triggerSource?: string;
}

export interface Logger {
  log(level: LogLevel, message: LogMessage, fields?: LogFields): void;
}
