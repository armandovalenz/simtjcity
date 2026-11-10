// Request log (Requirements 2.6, 12.3–12.5, 16.12). One JSON line per request. The
// builder is an allowlist, so a token, a claim other than the hashed subject and the
// role, a body or a metric value cannot reach a line.
import { sha256Hex, type ComparisonKind, type Role } from '@simtj/contracts';
import type { ComparisonEndpoint } from '../http/endpoints.js';
import type { ComparisonId, DemandRevisionId, ProjectId, RunId } from '../ids.js';

/** Service-local log values; not the run `FAILURE_CATEGORIES` of the contracts. */
export type ComparisonFailureCategory =
  | 'RUN_ARTIFACT_INVALID'
  | 'DEMAND_ARTIFACT_INVALID'
  | 'COMPARISON_ARTIFACT_INVALID'
  | 'STORE_UNAVAILABLE'
  | 'RESULT_CONTRACT_INVALID'
  | 'ACCESS_DENIED'
  | 'REQUEST_INVALID';

export interface RequestLog {
  requestId: string;
  correlationId: string;
  route: ComparisonEndpoint;
  projectId?: ProjectId;
  comparisonId?: ComparisonId;
  baselineRunId?: RunId;
  comparisonRunIds?: RunId[];
  comparable?: boolean;
  comparisonKind?: ComparisonKind;
  durationMs: number;
  status: number;
  failureCategory?: ComparisonFailureCategory;
  failedCheck?: string;
  failedRunId?: RunId;
  failedDemandRevisionId?: DemandRevisionId;
  callerSubjectHash: string;
  callerRole: Role | null;
}

/** Everything a caller may hand over; only `RequestLog` keys survive `buildRequestLog`. */
export type RequestLogInput = Omit<RequestLog, 'callerSubjectHash'> & {
  /** The Cognito `sub`; only its hash is logged. */
  callerSub: string;
} & Record<string, unknown>;

export const REQUEST_LOG_KEYS = Object.freeze([
  'requestId',
  'correlationId',
  'route',
  'projectId',
  'comparisonId',
  'baselineRunId',
  'comparisonRunIds',
  'comparable',
  'comparisonKind',
  'durationMs',
  'status',
  'failureCategory',
  'failedCheck',
  'failedRunId',
  'failedDemandRevisionId',
  'callerSubjectHash',
  'callerRole',
] as const);

/** `'sha256:'` plus the first 16 hex characters of sha256(sub). */
export function hashSubject(sub: string): string {
  return `sha256:${sha256Hex(sub).slice(0, 16)}`;
}

export function buildRequestLog(i: RequestLogInput): RequestLog {
  const { callerSub, ...rest } = i;
  const source: Record<string, unknown> = { ...rest, callerSubjectHash: hashSubject(callerSub) };
  const out: Record<string, unknown> = {};
  for (const key of REQUEST_LOG_KEYS) {
    if (Object.hasOwn(source, key) && source[key] !== undefined) out[key] = source[key];
  }
  return out as unknown as RequestLog;
}
