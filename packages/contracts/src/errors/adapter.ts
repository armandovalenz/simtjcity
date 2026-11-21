// Validation adapter (Requirements 1.3, 1.4, 6.6, 18.4; design "Validation
// adapter"). Turns native Zod issues into `ContractIssues`: one top-level code
// and RFC 6901 `fieldErrors[]` sorted by path, then code. The Python adapter in
// `validation.py` applies the same normalization table, so both languages report
// the same top-level code and the same set of paths.
//
// Field error messages come from fixed templates per field code. They never
// contain the rejected input; the only variable part of a field error is its
// JSON Pointer.

import type { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import { SEMVER_PATTERN } from '../primitives/schema-version.js';
import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  FIELD_ERROR_ENTRY_CODES,
  type ErrorCode,
  type FieldErrorCode,
  type FieldErrorEntryCode,
  type SchemaIssueCode,
} from './codes.js';
import type { ErrorEnvelope, FieldError } from './envelope.js';

/** Result of a failed validation: the top-level code and the field errors. */
export interface ContractIssues {
  readonly code: ErrorCode;
  /** Sorted by `path`, then `code`; each (path, code) pair appears once. */
  readonly fieldErrors: readonly FieldError[];
}

/**
 * Thrown by package functions that receive a value failing its contract, for
 * example `utcTimestampToEpochMillis` on a malformed string. The message is
 * fixed and never contains the value.
 */
export class ContractValidationError extends Error {
  override readonly name = 'ContractValidationError';
  readonly issues: ContractIssues;

  constructor(message: string, issues: ContractIssues) {
    super(message);
    this.issues = issues;
  }
}

// ---------------------------------------------------------------------------
// JSON Pointer (RFC 6901)
// ---------------------------------------------------------------------------

/** Escapes one reference token: `~` becomes `~0`, then `/` becomes `~1`. */
export function escapeReferenceToken(segment: PropertyKey): string {
  const raw = typeof segment === 'symbol' ? (segment.description ?? '') : String(segment);
  return raw.replaceAll('~', '~0').replaceAll('/', '~1');
}

/** The JSON Pointer of a Zod path; the empty path is the empty pointer. */
export function toJsonPointer(path: readonly PropertyKey[]): string {
  return path.map((segment) => `/${escapeReferenceToken(segment)}`).join('');
}

// ---------------------------------------------------------------------------
// FIELD_CODE_RULES
// ---------------------------------------------------------------------------

/**
 * Replaces the generic schema issue code of an issue with a domain field code.
 * A rule matches when every condition it sets holds. The generator copies this
 * table into Python, so it holds data only.
 */
export interface FieldCodeRule {
  readonly fieldCode: FieldErrorCode | SchemaIssueCode;
  /** The generic code the native issue maps to. */
  readonly schemaIssueCode: SchemaIssueCode;
  /** Only for this contract. */
  readonly contract?: string;
  /** The issue's pointer equals this pointer. */
  readonly pointer?: string;
  /** The issue's pointer ends with this pointer. */
  readonly pointerSuffix?: string;
  /** The rejected value equals this string. */
  readonly input?: string;
  /**
   * The rejected value (for a discriminator, the tag read from the element) is
   * a string whose well-formedness equals this flag (Well_Formed_String, 20.12).
   */
  readonly inputWellFormed?: boolean;
}

export const FIELD_CODE_RULES: readonly FieldCodeRule[] = Object.freeze([
  // 20.12 (DC-24): an enum, literal or discriminator failure on a string that is
  // not a Well_Formed_String is a type failure, as Pydantic's `string_unicode`.
  Object.freeze({
    fieldCode: 'INVALID_TYPE',
    schemaIssueCode: 'INVALID_ENUM',
    inputWellFormed: false,
  }),
  // 24.18: buses come only from transit lines.
  Object.freeze({
    fieldCode: 'OD_BUS_NOT_ALLOWED',
    schemaIssueCode: 'INVALID_ENUM',
    pointerSuffix: '/vehicleClass',
    input: 'bus',
  }),
  // 24.11: more than MAX_ZONES zones.
  Object.freeze({
    fieldCode: 'TOO_MANY_ZONES',
    schemaIssueCode: 'TOO_MANY_ITEMS',
    contract: 'ZoneSet',
    pointer: '/features',
  }),
  Object.freeze({
    fieldCode: 'TOO_MANY_ZONES',
    schemaIssueCode: 'TOO_MANY_ITEMS',
    contract: 'CreateZoneSetRequest',
    pointer: '/zones/features',
  }),
] satisfies FieldCodeRule[]);

// ---------------------------------------------------------------------------
// Message templates
// ---------------------------------------------------------------------------

/** Fixed `fieldErrors[].message` per field code. No template interpolates input. */
export const FIELD_ERROR_MESSAGES: Readonly<
  Record<SchemaIssueCode | FieldErrorCode | 'UNSUPPORTED_SCHEMA_VERSION', string>
> = Object.freeze({
  REQUIRED: 'This field is required.',
  UNDECLARED_PROPERTY: 'This property is not allowed here.',
  INVALID_TYPE: 'This value has the wrong type.',
  INVALID_ENUM: 'This value is not one of the allowed values.',
  INVALID_FORMAT: 'This value does not have the required format.',
  OUT_OF_RANGE: 'This value is outside the allowed range.',
  TOO_LONG: 'This value is too long.',
  TOO_SHORT: 'This value is too short.',
  TOO_MANY_ITEMS: 'This list has too many items.',
  TOO_FEW_ITEMS: 'This list has too few items.',
  DUPLICATE: 'This value duplicates an earlier entry.',
  INVARIANT_VIOLATED: 'This value breaks a rule of the contract.',
  NOT_A_BOX: 'The boundary must be an axis-aligned rectangle.',
  INVALID_POLYGON: 'The polygon is not valid.',
  SELF_INTERSECTING: 'The polygon intersects itself.',
  OUTSIDE_SERVICE_REGION: 'The geometry lies outside the service region.',
  INTERNAL_ZONE_OUTSIDE_STUDY_AREA: 'An internal zone must lie inside the study area.',
  SURROUNDING_ZONE_INSIDE_STUDY_AREA: 'A surrounding zone must lie outside the study area.',
  GATEWAY_EDGE_UNKNOWN: 'The gateway road segment is not in the network.',
  GATEWAY_EDGE_NOT_ON_BOUNDARY: 'The gateway road segment does not cross the study area boundary.',
  DUPLICATE_ZONE_ID: 'This zone ID is already used.',
  DUPLICATE_ZONE_NAME: 'This zone name is already used.',
  TOO_MANY_ZONES: 'The zone set has too many zones.',
  ZONE_HAS_NO_EDGES: 'The zone has no road segments.',
  DEMAND_SWITCH_REQUIRED: 'A demand switch is required.',
  DEMAND_REVISION_UNCHANGED: 'The demand revision is unchanged.',
  OD_BUS_NOT_ALLOWED: 'Buses come only from scenario transit lines; remove this OD cell.',
  ZONE_TOO_MANY_EDGES: 'The zone covers too many road segments.',
  OUTSIDE_FIXTURE_BOUNDARY: 'The area must lie inside the available Zona Río region.',
  AREA_TOO_LARGE: 'The area is larger than the allowed study area size.',
  AMBIGUOUS_EMAIL: 'More than one user has this email.',
  RUN_PROJECT_MISMATCH: 'This run belongs to a different project.',
  RUN_NOT_SUCCEEDED: 'This run has not succeeded.',
  DEMAND_REVISION_NOT_DIFFERENT: 'A demand comparison needs runs with different demand revisions.',
  COMPARABILITY_MISMATCH: 'These runs are not comparable.',
  SIGNAL_CYCLE_OUT_OF_RANGE: 'The total signal cycle time is outside the allowed range.',
  TRANSIT_ROUTE_UNROUTABLE: 'The transit stops cannot be reached in order on the permitted road segments.',
  TOPOLOGY_DEAD_END: 'This change leaves a road segment with no way out or no way in.',
  INVALID_OPERATION_TARGET: 'This change cannot be applied to the selected road segment or intersection.',
  TRIPS_MAY_REROUTE: 'Trips that use this road segment may take another route.',
  UNSUPPORTED_SCHEMA_VERSION: 'This schemaVersion is not supported by this reader.',
});

/** `fieldErrors[].message` for a code with no template. */
export const GENERIC_FIELD_MESSAGE = 'This value is not valid.';

function fieldErrorMessage(code: FieldErrorEntryCode): string {
  return (FIELD_ERROR_MESSAGES as Readonly<Record<string, string>>)[code] ?? GENERIC_FIELD_MESSAGE;
}

/** Default `ErrorEnvelope.message` per top-level code, when the caller gives none. */
export const TOP_LEVEL_MESSAGES: Readonly<Partial<Record<ErrorCode, string>>> = Object.freeze({
  VALIDATION_ERROR: 'The request failed validation.',
  UNSUPPORTED_SCHEMA_VERSION: 'The document schemaVersion is not supported.',
  CONFLICTING_OPERATIONS: 'The patch set contains conflicting operations.',
});

/** `ErrorEnvelope.message` for a top-level code with no default message. */
export const GENERIC_TOP_LEVEL_MESSAGE = 'The request could not be completed.';

// ---------------------------------------------------------------------------
// Native issue mapping
// ---------------------------------------------------------------------------

interface MappedIssue {
  readonly path: readonly PropertyKey[];
  readonly code: FieldErrorEntryCode;
  readonly input: unknown;
  readonly topCode?: ErrorCode;
  /** A well-formed `schemaVersion` the reader cannot read (18.4). */
  readonly unsupportedVersion?: boolean;
}

const FIELD_ERROR_ENTRY_CODE_SET: ReadonlySet<string> = new Set(FIELD_ERROR_ENTRY_CODES);
const ERROR_CODE_SET: ReadonlySet<string> = new Set(ERROR_CODES);

function isFieldErrorEntryCode(value: unknown): value is FieldErrorEntryCode {
  return typeof value === 'string' && FIELD_ERROR_ENTRY_CODE_SET.has(value);
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && ERROR_CODE_SET.has(value);
}

function sizeCode(origin: string, direction: 'big' | 'small'): SchemaIssueCode {
  switch (origin) {
    case 'string':
    case 'file':
      // A file size limit maps like Pydantic's bytes_too_long / bytes_too_short.
      return direction === 'big' ? 'TOO_LONG' : 'TOO_SHORT';
    case 'array':
    case 'set':
      return direction === 'big' ? 'TOO_MANY_ITEMS' : 'TOO_FEW_ITEMS';
    case 'number':
    case 'int':
    case 'bigint':
    case 'date':
      return 'OUT_OF_RANGE';
    default:
      return 'INVARIANT_VIOLATED';
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSchemaVersionPath(path: readonly PropertyKey[]): boolean {
  return path.length === 1 && path[0] === 'schemaVersion';
}

function mapIssue(issue: z.core.$ZodIssue, base: readonly PropertyKey[], out: MappedIssue[]): void {
  const path = [...base, ...issue.path];
  const input: unknown = issue.input;
  switch (issue.code) {
    case 'unrecognized_keys':
      // One entry per key, at the key's own path.
      for (const key of issue.keys) {
        out.push({ path: [...path, key], code: 'UNDECLARED_PROPERTY', input: undefined });
      }
      return;
    case 'invalid_type':
      // Parsed with `reportInput: true`, a missing key is the only undefined input.
      out.push({ path, code: input === undefined ? 'REQUIRED' : 'INVALID_TYPE', input });
      return;
    case 'invalid_value':
      // Parsed with `reportInput: true`, a missing key is the only undefined input: an absent
      // enum is REQUIRED, like every other absent field, and an unknown value is INVALID_ENUM
      // (DC-35; Pydantic's `missing` already maps to REQUIRED).
      out.push({ path, code: input === undefined ? 'REQUIRED' : 'INVALID_ENUM', input });
      return;
    case 'invalid_union': {
      if (issue.discriminator !== undefined) {
        // Unknown or missing discriminator: report at `<element>/type` (4.7).
        const tagged = path.at(-1) === issue.discriminator ? path : [...path, issue.discriminator];
        // The rule input is the tag value read from the element.
        const tag: unknown = isRecord(input) ? input[issue.discriminator] : input;
        out.push({ path: tagged, code: 'INVALID_ENUM', input: tag });
        return;
      }
      out.push({ path, code: 'INVALID_TYPE', input });
      return;
    }
    case 'invalid_format':
      out.push({
        path,
        code: 'INVALID_FORMAT',
        input,
        unsupportedVersion:
          isSchemaVersionPath(path) && typeof input === 'string' && SEMVER_PATTERN.test(input),
      });
      return;
    case 'too_big':
      out.push({ path, code: sizeCode(issue.origin, 'big'), input });
      return;
    case 'too_small':
      out.push({ path, code: sizeCode(issue.origin, 'small'), input });
      return;
    case 'not_multiple_of':
      out.push({ path, code: 'OUT_OF_RANGE', input });
      return;
    case 'invalid_key':
    case 'invalid_element':
      // Record keys and set/map elements: report the inner issues at this path.
      if (issue.issues.length === 0) {
        out.push({ path, code: 'INVARIANT_VIOLATED', input });
        return;
      }
      for (const inner of issue.issues) mapIssue(inner, path, out);
      return;
    case 'custom': {
      // Refinement issues (RF-nn) carry `{ fieldCode, topCode? }` in `params`.
      const params: Readonly<Record<string, unknown>> = issue.params ?? {};
      const fieldCode = params['fieldCode'];
      const topCode = params['topCode'];
      out.push({
        path,
        code: isFieldErrorEntryCode(fieldCode) ? fieldCode : 'INVARIANT_VIOLATED',
        input,
        ...(isErrorCode(topCode) ? { topCode } : {}),
      });
      return;
    }
    default:
      // A native issue code this adapter does not know.
      out.push({ path, code: 'INVARIANT_VIOLATED', input });
  }
}

function ruleMatches(
  rule: FieldCodeRule,
  issue: MappedIssue,
  pointer: string,
  contract: string | undefined,
): boolean {
  if (rule.schemaIssueCode !== issue.code) return false;
  if (rule.contract !== undefined && rule.contract !== contract) return false;
  if (rule.pointer !== undefined && rule.pointer !== pointer) return false;
  if (rule.pointerSuffix !== undefined && !pointer.endsWith(rule.pointerSuffix)) return false;
  if (rule.input !== undefined && rule.input !== issue.input) return false;
  if (
    rule.inputWellFormed !== undefined &&
    !(typeof issue.input === 'string' && issue.input.isWellFormed() === rule.inputWellFormed)
  ) {
    return false;
  }
  return true;
}

function applyFieldCodeRules(
  issue: MappedIssue,
  pointer: string,
  contract: string | undefined,
): FieldErrorEntryCode {
  const rule = FIELD_CODE_RULES.find((r) => ruleMatches(r, issue, pointer, contract));
  return rule === undefined ? issue.code : rule.fieldCode;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export interface ToContractIssuesOptions {
  /** Registered contract name, for rules scoped to one contract (`TOO_MANY_ZONES`). */
  readonly contract?: string;
}

/**
 * Normalizes Zod issues to `ContractIssues`. The error must come from a parse
 * with `reportInput: true`, so missing keys and `FIELD_CODE_RULES` inputs can be
 * told apart.
 *
 * Top-level code: `UNSUPPORTED_SCHEMA_VERSION` (alone, at `/schemaVersion`) when
 * a well-formed `schemaVersion` fails the reader pattern; otherwise the first
 * refinement `topCode` in sorted order; otherwise `VALIDATION_ERROR`.
 */
export function toContractIssues(
  error: z.ZodError | readonly z.core.$ZodIssue[],
  options: ToContractIssuesOptions = {},
): ContractIssues {
  const issues: readonly z.core.$ZodIssue[] = Array.isArray(error)
    ? (error as readonly z.core.$ZodIssue[])
    : (error as z.ZodError).issues;
  const mapped: MappedIssue[] = [];
  for (const issue of issues) mapIssue(issue, [], mapped);

  if (mapped.some((m) => m.unsupportedVersion === true)) {
    // Unknown fields are expected from an unknown version, so every other
    // field error is suppressed (18.4).
    return {
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      fieldErrors: [
        {
          path: '/schemaVersion',
          code: 'UNSUPPORTED_SCHEMA_VERSION',
          message: fieldErrorMessage('UNSUPPORTED_SCHEMA_VERSION'),
        },
      ],
    };
  }

  const entries = mapped.map((issue) => {
    const pointer = toJsonPointer(issue.path);
    return {
      path: pointer,
      code: applyFieldCodeRules(issue, pointer, options.contract),
      topCode: issue.topCode,
    };
  });
  entries.sort((a, b) => compareStrings(a.path, b.path) || compareStrings(a.code, b.code));

  const seen = new Set<string>();
  const fieldErrors: FieldError[] = [];
  let topCode: ErrorCode | undefined;
  for (const entry of entries) {
    topCode ??= entry.topCode;
    const key = `${entry.path}\u0000${entry.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fieldErrors.push({
      path: entry.path,
      code: entry.code,
      message: fieldErrorMessage(entry.code),
    });
  }
  return { code: topCode ?? 'VALIDATION_ERROR', fieldErrors };
}

// ---------------------------------------------------------------------------
// ErrorEnvelope
// ---------------------------------------------------------------------------

/** Cuts a string to at most `max` UTF-16 units without splitting a surrogate pair. */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** Longest prefix of whole reference tokens that fits `MAX_JSON_POINTER_LENGTH`. */
function clampPointer(pointer: string): string {
  const max = BOUNDS.MAX_JSON_POINTER_LENGTH;
  if (pointer.length <= max) return pointer;
  let result = '';
  for (const token of pointer.split('/').slice(1)) {
    const next = `${result}/${token}`;
    if (next.length > max) break;
    result = next;
  }
  return result;
}

/**
 * Wraps issues in an `ErrorEnvelope`. `retryable` comes from the error code
 * table, so a handler cannot set it wrongly (6.3). Field errors are capped at
 * `MAX_FIELD_ERRORS`, the message and pointers are kept within their bounds, and
 * each unpaired surrogate in them is replaced with U+FFFD (DC-24), so the result
 * always satisfies `ErrorEnvelopeSchema`.
 */
export function toErrorEnvelope(
  issues: ContractIssues,
  correlationId: string,
  message?: string,
): ErrorEnvelope {
  // An unpaired surrogate (from an undeclared key or a caller's message) becomes
  // U+FFFD before truncation, so the envelope passes its own schema (DC-24).
  const fieldErrors = issues.fieldErrors
    .slice(0, BOUNDS.MAX_FIELD_ERRORS)
    .map((fe) => ({
      path: clampPointer(fe.path.toWellFormed()),
      code: fe.code,
      message: fe.message,
    }));
  const text = message ?? TOP_LEVEL_MESSAGES[issues.code] ?? GENERIC_TOP_LEVEL_MESSAGE;
  return {
    code: issues.code,
    message: truncate(text.toWellFormed(), BOUNDS.MAX_MESSAGE_LENGTH),
    correlationId,
    retryable: ERROR_CODE_TABLE[issues.code].retryable,
    ...(fieldErrors.length > 0 ? { fieldErrors } : {}),
  };
}
