// Error codes (Requirements 6.2, 6.3, 6.8, 6.9, 6.10, 24.45, 24.46, 24.47) and the
// error code table of design "Error code table". `ERROR_CODES` follows the
// design's row numbers 1–43, so the generated Python constants keep the same order.

/** Top-level `ErrorEnvelope.code` values, in design table row order. */
export const ERROR_CODES = Object.freeze([
  // Rows 1–18: 6.2 and 6.3.
  'VALIDATION_ERROR',
  'UNSUPPORTED_SCHEMA_VERSION',
  'PAYLOAD_TOO_LARGE',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'IDEMPOTENCY_CONFLICT',
  'CONFLICTING_OPERATIONS',
  'UNKNOWN_REFERENCE',
  'NETWORK_REVISION_MISMATCH',
  'PATCH_SET_MISMATCH',
  'INCOMPARABLE_RUNS',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
  'LAST_ADMIN',
  'USER_NOT_ALLOWLISTED',
  // Rows 19–28: 24.45 and 24.46.
  'OD_UNKNOWN_ZONE',
  'OD_BUS_NOT_ALLOWED',
  'OD_SURROUNDING_SELF_PAIR',
  'ZONE_HAS_NO_SOURCE',
  'ZONE_HAS_NO_SINK',
  'TRAFFIC_INPUT_NOT_GATEWAY',
  'ZONE_SET_NOT_READY',
  'ZONE_SET_NETWORK_MISMATCH',
  'ZONE_SET_CHECKSUM_MISMATCH',
  'NETWORK_NOT_READY',
  // Rows 29–36: Demand_Builder codes (DC-2, 6.2, 6.8).
  'NETWORK_CHECKSUM_MISMATCH',
  'NETWORK_PARSE_FAILED',
  'DEMAND_UNROUTABLE_THRESHOLD',
  'DEMAND_EMPTY',
  'DEMAND_TRIP_CAP_EXCEEDED',
  'DEMAND_BUILD_TIMEOUT',
  'DEMAND_TOOL_FAILED',
  'DEMAND_PERSIST_FAILED',
  'DEFAULT_DEMAND_NO_GATEWAYS',
  'DEFAULT_ZONE_SET_INVALID',
  // Rows 37–41: access and realtime codes (6.2, 6.8).
  'ROLE_CONFLICT',
  'EVENT_INVALID',
  'PUBLISH_FAILED',
  'EVENT_SEQUENCE_STALE',
  'TOPIC_ID_INVALID',
  // Rows 42–43: project deletion codes (6.9, 6.10).
  'PROJECT_HAS_ACTIVE_RUNS',
  'PROJECT_DELETION_FAILED',
  // Helper proposal decision (DC-55, 17.34, 17.37).
  'PROPOSAL_DECIDED',
] as const);

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorCodeRow {
  readonly http: number;
  readonly retryable: boolean;
}

const row = (http: number, retryable: boolean): ErrorCodeRow => Object.freeze({ http, retryable });

/** Fixed HTTP status and `retryable` per error code (6.3). RF-15 enforces `retryable`. */
export const ERROR_CODE_TABLE: Readonly<Record<ErrorCode, ErrorCodeRow>> = Object.freeze({
  VALIDATION_ERROR: row(400, false),
  UNSUPPORTED_SCHEMA_VERSION: row(400, false),
  PAYLOAD_TOO_LARGE: row(413, false),
  UNAUTHENTICATED: row(401, false),
  FORBIDDEN: row(403, false),
  NOT_FOUND: row(404, false),
  VERSION_CONFLICT: row(409, false),
  IDEMPOTENCY_CONFLICT: row(409, false),
  CONFLICTING_OPERATIONS: row(400, false),
  UNKNOWN_REFERENCE: row(400, false),
  NETWORK_REVISION_MISMATCH: row(409, false),
  PATCH_SET_MISMATCH: row(500, false),
  INCOMPARABLE_RUNS: row(409, false),
  RATE_LIMITED: row(429, true),
  SERVICE_UNAVAILABLE: row(503, true),
  INTERNAL_ERROR: row(500, false),
  LAST_ADMIN: row(409, false),
  USER_NOT_ALLOWLISTED: row(404, false),
  OD_UNKNOWN_ZONE: row(400, false),
  OD_BUS_NOT_ALLOWED: row(400, false),
  OD_SURROUNDING_SELF_PAIR: row(400, false),
  ZONE_HAS_NO_SOURCE: row(400, false),
  ZONE_HAS_NO_SINK: row(400, false),
  TRAFFIC_INPUT_NOT_GATEWAY: row(400, false),
  ZONE_SET_NOT_READY: row(409, false),
  ZONE_SET_NETWORK_MISMATCH: row(409, false),
  ZONE_SET_CHECKSUM_MISMATCH: row(500, false),
  NETWORK_NOT_READY: row(409, true),
  NETWORK_CHECKSUM_MISMATCH: row(500, false),
  NETWORK_PARSE_FAILED: row(500, false),
  DEMAND_UNROUTABLE_THRESHOLD: row(422, false),
  DEMAND_EMPTY: row(422, false),
  DEMAND_TRIP_CAP_EXCEEDED: row(400, false),
  DEMAND_BUILD_TIMEOUT: row(504, true),
  DEMAND_TOOL_FAILED: row(500, false),
  DEMAND_PERSIST_FAILED: row(503, true),
  DEFAULT_DEMAND_NO_GATEWAYS: row(422, false),
  DEFAULT_ZONE_SET_INVALID: row(500, false),
  ROLE_CONFLICT: row(409, false),
  EVENT_INVALID: row(400, false),
  PUBLISH_FAILED: row(503, true),
  EVENT_SEQUENCE_STALE: row(409, false),
  TOPIC_ID_INVALID: row(400, false),
  PROJECT_HAS_ACTIVE_RUNS: row(409, false),
  PROJECT_DELETION_FAILED: row(503, true),
  PROPOSAL_DECIDED: row(409, false),
});

/** Domain `fieldErrors[].code` values under top-level `VALIDATION_ERROR` (24.47). */
export const FIELD_ERROR_CODES = Object.freeze({
  NOT_A_BOX: Object.freeze({ retryable: false }),
  INVALID_POLYGON: Object.freeze({ retryable: false }),
  SELF_INTERSECTING: Object.freeze({ retryable: false }),
  OUTSIDE_SERVICE_REGION: Object.freeze({ retryable: false }),
  INTERNAL_ZONE_OUTSIDE_STUDY_AREA: Object.freeze({ retryable: false }),
  SURROUNDING_ZONE_INSIDE_STUDY_AREA: Object.freeze({ retryable: false }),
  GATEWAY_EDGE_UNKNOWN: Object.freeze({ retryable: false }),
  GATEWAY_EDGE_NOT_ON_BOUNDARY: Object.freeze({ retryable: false }),
  DUPLICATE_ZONE_ID: Object.freeze({ retryable: false }),
  DUPLICATE_ZONE_NAME: Object.freeze({ retryable: false }),
  TOO_MANY_ZONES: Object.freeze({ retryable: false }),
  ZONE_HAS_NO_EDGES: Object.freeze({ retryable: false }),
  DEMAND_SWITCH_REQUIRED: Object.freeze({ retryable: false }),
  DEMAND_REVISION_UNCHANGED: Object.freeze({ retryable: false }),
  OD_BUS_NOT_ALLOWED: Object.freeze({ retryable: false }),
  // X-01 (geospatial-persistence): study area and zone validation.
  ZONE_TOO_MANY_EDGES: Object.freeze({ retryable: false }),
  OUTSIDE_FIXTURE_BOUNDARY: Object.freeze({ retryable: false }),
  AREA_TOO_LARGE: Object.freeze({ retryable: false }),
  // web-shell-auth 18.14 / geospatial-persistence 22.8: more than one user has the email.
  AMBIGUOUS_EMAIL: Object.freeze({ retryable: false }),
  // scenario-comparison CR-07 (DC-31): comparison request validation.
  RUN_PROJECT_MISMATCH: Object.freeze({ retryable: false }),
  RUN_NOT_SUCCEEDED: Object.freeze({ retryable: false }),
  DEMAND_REVISION_NOT_DIFFERENT: Object.freeze({ retryable: false }),
  COMPARABILITY_MISMATCH: Object.freeze({ retryable: false }),
  // 2d-editor G-03 (DC-36): the patch-set validator's issue codes that are not generic schema
  // codes. They reach a `fieldErrors[]` entry when a save is rejected for the same reason.
  SIGNAL_CYCLE_OUT_OF_RANGE: Object.freeze({ retryable: false }),
  TRANSIT_ROUTE_UNROUTABLE: Object.freeze({ retryable: false }),
  TOPOLOGY_DEAD_END: Object.freeze({ retryable: false }),
  INVALID_OPERATION_TARGET: Object.freeze({ retryable: false }),
  TRIPS_MAY_REROUTE: Object.freeze({ retryable: false }),
} as const);

export type FieldErrorCode = keyof typeof FIELD_ERROR_CODES;

/** Generic field codes the validation adapter maps native issues to (design FIELD_CODE_RULES). */
export const SCHEMA_ISSUE_CODES = Object.freeze([
  'REQUIRED',
  'UNDECLARED_PROPERTY',
  'INVALID_TYPE',
  'INVALID_ENUM',
  'INVALID_FORMAT',
  'OUT_OF_RANGE',
  'TOO_LONG',
  'TOO_SHORT',
  'TOO_MANY_ITEMS',
  'TOO_FEW_ITEMS',
  'DUPLICATE',
  'INVARIANT_VIOLATED',
] as const);

export type SchemaIssueCode = (typeof SCHEMA_ISSUE_CODES)[number];

/** `fieldErrors[].code` domain: `ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES`, deduplicated. */
export const FIELD_ERROR_ENTRY_CODES = Object.freeze([
  ...new Set<string>([
    ...ERROR_CODES,
    ...(Object.keys(FIELD_ERROR_CODES) as FieldErrorCode[]),
    ...SCHEMA_ISSUE_CODES,
  ]),
] as (ErrorCode | FieldErrorCode | SchemaIssueCode)[]);

export type FieldErrorEntryCode = ErrorCode | FieldErrorCode | SchemaIssueCode;
