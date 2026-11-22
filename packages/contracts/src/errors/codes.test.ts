import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  FIELD_ERROR_CODES,
  FIELD_ERROR_ENTRY_CODES,
  SCHEMA_ISSUE_CODES,
} from './codes.js';

describe('ERROR_CODES and ERROR_CODE_TABLE', () => {
  it('holds 45 unique codes, each with exactly one table row', () => {
    expect(ERROR_CODES).toHaveLength(45);
    expect(new Set(ERROR_CODES).size).toBe(45);
    expect(Object.keys(ERROR_CODE_TABLE).sort()).toEqual([...ERROR_CODES].sort());
  });

  it('maps the criterion-fixed rows (6.3, 6.8, 6.10, 24.46)', () => {
    expect(ERROR_CODE_TABLE.LAST_ADMIN).toEqual({ http: 409, retryable: false });
    expect(ERROR_CODE_TABLE.USER_NOT_ALLOWLISTED).toEqual({ http: 404, retryable: false });
    expect(ERROR_CODE_TABLE.ROLE_CONFLICT).toEqual({ http: 409, retryable: false });
    expect(ERROR_CODE_TABLE.DEMAND_BUILD_TIMEOUT).toEqual({ http: 504, retryable: true });
    expect(ERROR_CODE_TABLE.DEMAND_PERSIST_FAILED).toEqual({ http: 503, retryable: true });
    expect(ERROR_CODE_TABLE.DEMAND_TRIP_CAP_EXCEEDED).toEqual({ http: 400, retryable: false });
    expect(ERROR_CODE_TABLE.PUBLISH_FAILED).toEqual({ http: 503, retryable: true });
    expect(ERROR_CODE_TABLE.EVENT_SEQUENCE_STALE).toEqual({ http: 409, retryable: false });
    expect(ERROR_CODE_TABLE.NETWORK_NOT_READY).toEqual({ http: 409, retryable: true });
    expect(ERROR_CODE_TABLE.ZONE_SET_CHECKSUM_MISMATCH).toEqual({ http: 500, retryable: false });
    expect(ERROR_CODE_TABLE.PROJECT_HAS_ACTIVE_RUNS).toEqual({ http: 409, retryable: false });
    expect(ERROR_CODE_TABLE.PROJECT_DELETION_FAILED).toEqual({ http: 503, retryable: true });
    expect(ERROR_CODE_TABLE.DEFAULT_DEMAND_NO_GATEWAYS).toEqual({ http: 422, retryable: false });
    expect(ERROR_CODE_TABLE.DEFAULT_ZONE_SET_INVALID).toEqual({ http: 500, retryable: false });
  });

  it('marks exactly the 7 retryable rows of the design table', () => {
    const retryable = ERROR_CODES.filter((c) => ERROR_CODE_TABLE[c].retryable).sort();
    expect(retryable).toEqual(
      [
        'RATE_LIMITED',
        'SERVICE_UNAVAILABLE',
        'NETWORK_NOT_READY',
        'DEMAND_BUILD_TIMEOUT',
        'DEMAND_PERSIST_FAILED',
        'PUBLISH_FAILED',
        'PROJECT_DELETION_FAILED',
      ].sort(),
    );
  });
});

describe('FIELD_ERROR_CODES and SCHEMA_ISSUE_CODES', () => {
  it('holds 28 field codes, all non-retryable (24.47, X-01, AMBIGUOUS_EMAIL)', () => {
    const entries = Object.entries(FIELD_ERROR_CODES);
    // 15 from 24.47 plus the three geospatial-persistence codes of gap X-01, plus AMBIGUOUS_EMAIL, plus the four comparison codes of CR-07 (DC-31), plus the five editor codes of G-03 (DC-36).
    expect(entries).toHaveLength(28);
    expect(Object.keys(FIELD_ERROR_CODES)).toEqual(
      expect.arrayContaining([
        'ZONE_TOO_MANY_EDGES',
        'OUTSIDE_FIXTURE_BOUNDARY',
        'AREA_TOO_LARGE',
        'AMBIGUOUS_EMAIL',
        'RUN_PROJECT_MISMATCH',
        'RUN_NOT_SUCCEEDED',
        'DEMAND_REVISION_NOT_DIFFERENT',
        'COMPARABILITY_MISMATCH',
        'SIGNAL_CYCLE_OUT_OF_RANGE',
        'TRANSIT_ROUTE_UNROUTABLE',
        'TOPOLOGY_DEAD_END',
        'INVALID_OPERATION_TARGET',
        'TRIPS_MAY_REROUTE',
      ]),
    );
    for (const [, value] of entries) expect(value).toEqual({ retryable: false });
  });

  it('builds the fieldErrors code domain as the deduplicated union', () => {
    const union = new Set<string>([
      ...ERROR_CODES,
      ...Object.keys(FIELD_ERROR_CODES),
      ...SCHEMA_ISSUE_CODES,
    ]);
    expect(new Set(FIELD_ERROR_ENTRY_CODES)).toEqual(union);
    expect(FIELD_ERROR_ENTRY_CODES).toHaveLength(union.size);
  });
});
