// LABELED STOPGAP — NOT A CONTRACT. These names are requested from `contracts-agent`
// (design "Contract requests", CR-03, CR-05, CR-07) and do not exist in
// `@simtj/contracts` yet. Each is defined here, once, with the exact value the design
// gives, so the pure core can be built and tested. `contract-prerequisites.test.ts`
// fails by design while the contract lacks them; when a name lands, delete its stopgap
// here and import it from `@simtj/contracts` instead.
import {
  COMPARISON_KINDS,
  ID_PATTERNS,
  MAX_COMPARISON_RUNS,
  type ComparisonKind,
  type FieldErrorEntryCode,
} from '@simtj/contracts';

/** STOPGAP for CR-05 `COMPARISON_ALGORITHM_VERSION`. */
export const COMPARISON_ALGORITHM_VERSION = '1' as const;

/** STOPGAP for CR-05 `DEMAND_COMPARABILITY_FIELDS` (order of the glossary). */
export const DEMAND_COMPARABILITY_FIELDS = Object.freeze([
  'networkRevisionId',
  'interventionsChecksum',
  'demandRevisionId',
  'seed',
  'durationSeconds',
  'sumoVersion',
] as const);
export type DemandComparabilityField = (typeof DEMAND_COMPARABILITY_FIELDS)[number];

/** STOPGAP for CR-07: the four new `FIELD_ERROR_CODES`. */
export const GAP_FIELD_CODES = Object.freeze([
  'RUN_PROJECT_MISMATCH',
  'RUN_NOT_SUCCEEDED',
  'DEMAND_REVISION_NOT_DIFFERENT',
  'COMPARABILITY_MISMATCH',
] as const);
export type GapFieldCode = (typeof GAP_FIELD_CODES)[number];

/** A `fieldErrors` entry whose code may be one of the CR-07 stopgap codes. */
export interface ComparisonFieldError {
  path: string;
  code: FieldErrorEntryCode | GapFieldCode;
  message: string;
}

/** STOPGAP for CR-03 `CreateComparisonRequest` (strict). */
export interface CreateComparisonRequest {
  projectId: string;
  baselineRunId: string;
  comparisonRunIds: string[];
  requireComparable?: boolean;
  comparisonKind?: ComparisonKind;
}

const DECLARED_KEYS = Object.freeze([
  'projectId',
  'baselineRunId',
  'comparisonRunIds',
  'requireComparable',
  'comparisonKind',
] as const);

/** RFC 6901 token escaping. */
export function pointerToken(token: string | number): string {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * STOPGAP for `parseContract('CreateComparisonRequest', body)` (CR-03): a strict parse
 * with the field codes of the adapter (`UNDECLARED_PROPERTY`, `REQUIRED`, `INVALID_TYPE`,
 * `INVALID_FORMAT`, `INVALID_ENUM`, `TOO_FEW_ITEMS`, `TOO_MANY_ITEMS`).
 */
export function parseCreateComparisonRequest(
  body: unknown,
): { ok: true; value: CreateComparisonRequest } | { ok: false; errors: ComparisonFieldError[] } {
  const errors: ComparisonFieldError[] = [];
  const add = (path: string, code: ComparisonFieldError['code'], message: string): void => {
    errors.push({ path, code, message });
  };
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return {
      ok: false,
      errors: [{ path: '', code: 'INVALID_TYPE', message: 'Expected an object.' }],
    };
  }
  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(DECLARED_KEYS as readonly string[]).includes(key)) {
      add(`/${pointerToken(key)}`, 'UNDECLARED_PROPERTY', 'Unexpected property.');
    }
  }
  const idField = (key: 'projectId' | 'baselineRunId', pattern: RegExp): string | undefined => {
    if (!Object.hasOwn(record, key) || record[key] === undefined) {
      add(`/${key}`, 'REQUIRED', 'Required.');
      return undefined;
    }
    const v = record[key];
    if (typeof v !== 'string') {
      add(`/${key}`, 'INVALID_TYPE', 'Expected a string.');
      return undefined;
    }
    if (!pattern.test(v)) {
      add(`/${key}`, 'INVALID_FORMAT', 'Invalid identifier.');
      return undefined;
    }
    return v;
  };
  const projectId = idField('projectId', ID_PATTERNS.prj);
  const baselineRunId = idField('baselineRunId', ID_PATTERNS.run);
  const ids: string[] = [];
  let idsOk = false;
  if (!Object.hasOwn(record, 'comparisonRunIds') || record['comparisonRunIds'] === undefined) {
    add('/comparisonRunIds', 'REQUIRED', 'Required.');
  } else if (!Array.isArray(record['comparisonRunIds'])) {
    add('/comparisonRunIds', 'INVALID_TYPE', 'Expected an array.');
  } else {
    const arr = record['comparisonRunIds'] as unknown[];
    if (arr.length < 1) add('/comparisonRunIds', 'TOO_FEW_ITEMS', 'At least one candidate run.');
    else if (arr.length > MAX_COMPARISON_RUNS) {
      add('/comparisonRunIds', 'TOO_MANY_ITEMS', 'Too many candidate runs.');
    } else {
      idsOk = true;
      arr.forEach((v, k) => {
        if (typeof v !== 'string') {
          add(`/comparisonRunIds/${String(k)}`, 'INVALID_TYPE', 'Expected a string.');
          idsOk = false;
        } else if (!ID_PATTERNS.run.test(v)) {
          add(`/comparisonRunIds/${String(k)}`, 'INVALID_FORMAT', 'Invalid identifier.');
          idsOk = false;
        } else ids.push(v);
      });
    }
  }
  let requireComparable: boolean | undefined;
  if (Object.hasOwn(record, 'requireComparable') && record['requireComparable'] !== undefined) {
    if (typeof record['requireComparable'] === 'boolean') {
      requireComparable = record['requireComparable'];
    } else add('/requireComparable', 'INVALID_TYPE', 'Expected a boolean.');
  }
  let comparisonKind: ComparisonKind | undefined;
  if (Object.hasOwn(record, 'comparisonKind') && record['comparisonKind'] !== undefined) {
    const k = record['comparisonKind'];
    if (typeof k === 'string' && (COMPARISON_KINDS as readonly string[]).includes(k)) {
      comparisonKind = k as ComparisonKind;
    } else add('/comparisonKind', 'INVALID_ENUM', 'Unknown comparison kind.');
  }
  if (errors.length > 0 || projectId === undefined || baselineRunId === undefined || !idsOk) {
    return { ok: false, errors };
  }
  const value: CreateComparisonRequest = { projectId, baselineRunId, comparisonRunIds: ids };
  if (requireComparable !== undefined) value.requireComparable = requireComparable;
  if (comparisonKind !== undefined) value.comparisonKind = comparisonKind;
  return { ok: true, value };
}
