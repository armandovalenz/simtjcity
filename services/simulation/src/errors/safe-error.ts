// Safe errors (Requirements 8.7, 15.4, 15.6). An Error_Envelope is built only from a
// `SimulationError` (a code plus a key into the fixed MESSAGES table) or, for anything
// else, from the generic INTERNAL_ERROR text. `err.message` and `err.stack` never reach a
// response, and `retryable` always comes from ERROR_CODE_TABLE.
import {
  ERROR_CODE_TABLE,
  MAX_MESSAGE_LENGTH,
  parseContract,
  type ErrorCode,
  type ErrorEnvelope,
  type FieldError,
} from '@simtj/contracts';

/** The fixed message texts. Users do not know "edge" or "junction": no jargon here. */
export const MESSAGES = Object.freeze({
  INTERNAL: 'Internal error.',
  NOT_FOUND: 'Not found.',
  FORBIDDEN: 'You do not have permission to do this.',
  VALIDATION: 'The request is not valid.',
  IDEMPOTENCY_CONFLICT: 'This idempotency key was already used for a different request.',
  PRECOMPUTED_PAUSED: 'The demo is showing precomputed replay data. New runs are paused.',
  UNAVAILABLE: 'The service is temporarily unavailable. Try again.',
  LIMITS_UNREADABLE: 'The run limits could not be read. Try again.',
  VERSION_NOT_READY: 'The scenario version is not ready to run. Its status is {status}.',
  NETWORK_REVISION_MISMATCH:
    'The demand revision does not match the network revision of the scenario version.',
  DURATION_OUT_OF_RANGE: 'The run duration is outside the allowed range.',
  STUDY_AREA_TOO_LARGE: 'The study area is larger than the allowed size for a run.',
  RATE_LIMITED_ACTIVE: 'Too many runs are active right now. Try again later.',
  RATE_LIMITED_DAILY: 'The daily run limit was reached. Try again tomorrow.',
  START_FAILED: 'The run could not be started. Start a new run.',
  RUN_NOT_SUCCEEDED: 'Results are available only for a run that succeeded. This run is {status}.',
} as const);
const STATUS_NAME = /^[A-Z][A-Z_]{0,31}$/;
export type MessageKey = keyof typeof MESSAGES;

export class SimulationError extends Error {
  readonly code: ErrorCode;
  readonly messageKey: MessageKey;
  readonly fieldErrors: readonly FieldError[] | undefined;
  /** The one placeholder a fixed message may carry: a status name such as `RUNNING`. */
  readonly status: string | undefined;
  /**
   * An explicit HTTP status for the few documented cases where the design fixes a status the
   * code table does not (`VALIDATION_ERROR` for a state conflict is 409, not 400).
   */
  readonly httpStatus: number | undefined;
  constructor(
    code: ErrorCode,
    messageKey: MessageKey,
    fieldErrors?: readonly FieldError[],
    params?: { readonly status?: string; readonly http?: number },
  ) {
    super(messageKey);
    this.name = 'SimulationError';
    this.code = code;
    this.messageKey = messageKey;
    this.fieldErrors = fieldErrors;
    this.status = params?.status;
    this.httpStatus = params?.http;
  }
}

/** HTTP status of an error code, from the contract table. */
export function httpStatusOf(code: ErrorCode): number {
  return ERROR_CODE_TABLE[code].http;
}

// Patterns of text that must never leave the service (8.7). A line that matches any of
// them is removed whole: a partial redaction could leave a usable fragment.
const LEAK_PATTERNS: readonly RegExp[] = [
  /^\s*at\s+\S/, // stack frame
  /\(\S*:\d+(:\d+)?\)/, // frame location
  /Traceback \(most recent call last\)|^\s*File ".*", line \d+/,
  /(?:[A-Za-z]:\\|\/)(?:[\w.@~-]+[\\/])+[\w.@~-]*/, // file path
  /\barn:aws[\w-]*:/i, // ARN
  /\d{12}/, // account ID
  /\bsimtj-[a-z0-9.-]+/i, // bucket names
  /https?:\/\//i, // URLs, presigned ones included
  /X-Amz-/i,
  /\beyJ[\w-]*\.[\w-]+\.[\w-]*/, // JWT-shaped
];

/** Cuts to `max` UTF-16 units without leaving half of a surrogate pair at the end. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

const GENERIC_FAILURE_MESSAGE = 'The run failed.';

/**
 * Second line of defence for a stored failure message: drop leaking lines, then truncate
 * to MAX_MESSAGE_LENGTH. Messages normally come from fixed templates.
 */
export function sanitizeFailureMessage(text: string): string {
  const kept = text
    .split(/\r\n|\n|\r/)
    .filter((line) => !LEAK_PATTERNS.some((pattern) => pattern.test(line)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const bounded = truncate(kept, MAX_MESSAGE_LENGTH).trim();
  return bounded === '' ? GENERIC_FAILURE_MESSAGE : bounded;
}

function safeFieldErrors(fieldErrors: readonly FieldError[]): FieldError[] {
  return fieldErrors.map((fe) => {
    const message = sanitizeFailureMessage(fe.message);
    return {
      path: fe.path,
      code: fe.code,
      message: message === GENERIC_FAILURE_MESSAGE ? 'Invalid value.' : message,
    };
  });
}

function internalEnvelope(correlationId: string): ErrorEnvelope {
  return {
    code: 'INTERNAL_ERROR',
    message: MESSAGES.INTERNAL,
    correlationId,
    retryable: ERROR_CODE_TABLE.INTERNAL_ERROR.retryable,
  };
}

/** Builds the response envelope for any thrown value. Never throws. */
export function toSafeEnvelope(err: unknown, correlationId: string): ErrorEnvelope {
  if (!(err instanceof SimulationError)) return internalEnvelope(correlationId);
  const template = Object.hasOwn(MESSAGES, err.messageKey) ? MESSAGES[err.messageKey] : undefined;
  // `{status}` takes a status name only (upper-case letters and underscores), never free text.
  const message =
    template === undefined
      ? undefined
      : template.replace(
          '{status}',
          err.status !== undefined && STATUS_NAME.test(err.status) ? err.status : 'unknown',
        );
  if (message === undefined || !Object.hasOwn(ERROR_CODE_TABLE, err.code)) {
    return internalEnvelope(correlationId);
  }
  const envelope: ErrorEnvelope = {
    code: err.code,
    message,
    correlationId,
    retryable: ERROR_CODE_TABLE[err.code].retryable,
    ...(err.fieldErrors === undefined || err.fieldErrors.length === 0
      ? {}
      : { fieldErrors: safeFieldErrors(err.fieldErrors) }),
  };
  // A defect in the caller's input (for example a malformed correlationId) must not turn
  // into a leak or a crash: fall back to the generic envelope.
  return parseContract('ErrorEnvelope', envelope).ok ? envelope : internalEnvelope(correlationId);
}
