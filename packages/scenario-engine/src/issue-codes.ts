// The nine validation issue codes and their severities (2d-editor design "Issue codes").
// `CONFLICTING_OPERATIONS` is already an ERROR_CODES member; the other four editor codes are
// FIELD_ERROR_CODES entries with `retryable: false` (A-05).
export const ISSUE_CODES = [
  'VALIDATION_ERROR',
  'NETWORK_REVISION_MISMATCH',
  'UNKNOWN_REFERENCE',
  'INVALID_OPERATION_TARGET',
  'CONFLICTING_OPERATIONS',
  'SIGNAL_CYCLE_OUT_OF_RANGE',
  'TOPOLOGY_DEAD_END',
  'TRANSIT_ROUTE_UNROUTABLE',
  'TRIPS_MAY_REROUTE',
] as const;

export type IssueCode = (typeof ISSUE_CODES)[number];

export type IssueSeverity = 'ERROR' | 'WARNING';

export const ISSUE_SEVERITY: Readonly<Record<IssueCode, IssueSeverity>> = {
  VALIDATION_ERROR: 'ERROR',
  NETWORK_REVISION_MISMATCH: 'ERROR',
  UNKNOWN_REFERENCE: 'ERROR',
  INVALID_OPERATION_TARGET: 'ERROR',
  CONFLICTING_OPERATIONS: 'ERROR',
  SIGNAL_CYCLE_OUT_OF_RANGE: 'ERROR',
  TOPOLOGY_DEAD_END: 'ERROR',
  TRANSIT_ROUTE_UNROUTABLE: 'ERROR',
  TRIPS_MAY_REROUTE: 'WARNING',
};
