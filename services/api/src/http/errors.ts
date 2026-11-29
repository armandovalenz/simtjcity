import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  toErrorEnvelope as contractToErrorEnvelope,
  type ContractIssues,
  type ErrorCode,
  type ErrorEnvelope,
  type FieldError,
} from '@simtj/contracts';

/**
 * The fixed message of every error code (16.5). A message never holds a stack
 * trace, exception name, table name, S3 key or input value. "Road segment" and
 * "intersection" are the user-facing words for an edge and a junction.
 */
export const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = Object.freeze({
  VALIDATION_ERROR: 'The request failed validation.',
  UNSUPPORTED_SCHEMA_VERSION: 'The document schemaVersion is not supported.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  UNAUTHENTICATED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  NOT_FOUND: 'The requested resource was not found.',
  VERSION_CONFLICT: 'The scenario was changed by another save. Reload and try again.',
  IDEMPOTENCY_CONFLICT: 'The Idempotency-Key was already used with a different request.',
  CONFLICTING_OPERATIONS: 'The patch set holds operations that conflict with each other.',
  UNKNOWN_REFERENCE: 'The patch set refers to a road segment or intersection that does not exist.',
  NETWORK_REVISION_MISMATCH: 'The request refers to a different network revision.',
  PATCH_SET_MISMATCH: 'The stored patch set does not match its checksum.',
  INCOMPARABLE_RUNS: 'The runs cannot be compared.',
  RATE_LIMITED: 'Too many requests. Try again shortly.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Try again shortly.',
  INTERNAL_ERROR: 'An internal error occurred.',
  LAST_ADMIN: 'The last Admin cannot be removed or disabled.',
  USER_NOT_ALLOWLISTED: 'The user is not on the allowlist.',
  OD_UNKNOWN_ZONE: 'A demand entry refers to a zone that does not exist.',
  OD_BUS_NOT_ALLOWED: 'Buses come only from transit lines.',
  OD_SURROUNDING_SELF_PAIR: 'A surrounding zone cannot be paired with itself.',
  ZONE_HAS_NO_SOURCE: 'A zone has demand to send but no source road segment.',
  ZONE_HAS_NO_SINK: 'A zone has demand to receive but no sink road segment.',
  TRAFFIC_INPUT_NOT_GATEWAY: 'A traffic input is not on a gateway road segment.',
  ZONE_SET_NOT_READY: 'The zone set is not ready.',
  ZONE_SET_NETWORK_MISMATCH: 'The zone set was built for a different network revision.',
  ZONE_SET_CHECKSUM_MISMATCH: 'The stored zone set does not match its checksum.',
  NETWORK_NOT_READY: 'The study area network is not ready yet.',
  NETWORK_CHECKSUM_MISMATCH: 'The stored network does not match its checksum.',
  NETWORK_PARSE_FAILED: 'The stored network could not be read.',
  DEMAND_UNROUTABLE_THRESHOLD: 'Too much of the demand cannot be routed on this network.',
  DEMAND_EMPTY: 'The demand holds no trips.',
  DEMAND_TRIP_CAP_EXCEEDED: 'The demand holds more trips than allowed.',
  DEMAND_BUILD_TIMEOUT: 'The demand build took too long.',
  DEMAND_TOOL_FAILED: 'The demand build tool failed.',
  DEMAND_PERSIST_FAILED: 'The demand build result could not be saved. Try again.',
  DEFAULT_DEMAND_NO_GATEWAYS:
    'The study area has no road segments that connect to the surrounding network, so default demand cannot be built.',
  DEFAULT_ZONE_SET_INVALID: 'The default zone set could not be used.',
  ROLE_CONFLICT: 'The user already holds a different role.',
  EVENT_INVALID: 'The event is invalid.',
  PUBLISH_FAILED: 'The event could not be published. Try again.',
  EVENT_SEQUENCE_STALE: 'The event is older than the latest one.',
  TOPIC_ID_INVALID: 'The topic identifier is invalid.',
  PROJECT_HAS_ACTIVE_RUNS: 'The project has runs in progress.',
  PROJECT_DELETION_FAILED: 'The project could not be fully deleted. Try again.',
  PROPOSAL_DECIDED: 'The proposal was already approved or rejected.',
});

// Fail at load, not at request time, if a code ever lacks a message.
for (const code of ERROR_CODES) {
  if (typeof ERROR_MESSAGES[code] !== 'string' || ERROR_MESSAGES[code] === '') {
    throw new Error(`missing error message for ${code}`);
  }
}

/** HTTP status of a code. Always from the table (GP-3). */
export function httpStatus(code: ErrorCode): number {
  return ERROR_CODE_TABLE[code].http;
}

/**
 * Builds the Error_Envelope: `retryable` from `ERROR_CODE_TABLE`, the message
 * from the fixed catalogue, field errors from the contract adapter.
 */
export function toErrorEnvelope(
  issues: ContractIssues | ErrorCode,
  correlationId: string,
  message?: string,
): ErrorEnvelope {
  const normalized: ContractIssues =
    typeof issues === 'string' ? { code: issues, fieldErrors: [] } : issues;
  return contractToErrorEnvelope(
    normalized,
    correlationId,
    message ?? ERROR_MESSAGES[normalized.code],
  );
}

/**
 * Templated message variants (5.2, 2.11): the fixed catalogue text plus one
 * server-chosen identifier. The arguments are a version ID (`v000002`) and a
 * study area status, never user input, so no template can leak internals (16.5).
 */
export const ERROR_MESSAGE_TEMPLATES = Object.freeze({
  VERSION_CONFLICT: (currentHeadVersionId: string): string =>
    `The scenario was changed by another save. The current head is ${currentHeadVersionId}. Reload and try again.`,
  NETWORK_NOT_READY: (studyAreaStatus: string): string =>
    `The study area network is not ready yet. Its status is ${studyAreaStatus}.`,
});

/** A failure a handler throws or returns: a code plus optional field errors. */
export class DomainError extends Error {
  override readonly name = 'DomainError';

  /**
   * `message` overrides the catalogue text; use only the templates above.
   * Without it the message is the fixed text of the code.
   */
  constructor(
    readonly code: ErrorCode,
    readonly fieldErrors: readonly FieldError[] = [],
    message?: string,
  ) {
    super(message ?? ERROR_MESSAGES[code]);
  }

  get issues(): ContractIssues {
    return { code: this.code, fieldErrors: this.fieldErrors };
  }
}
