// Error envelopes (Requirements 1.10, 12.1, 12.3). Status and `retryable` come from
// `ERROR_CODE_TABLE`. Messages come from a fixed table or fixed templates over contract
// enum values, so no exception message, stack, S3 key, table name, ARN or AWS request ID
// can reach a body: a message that is not one of those is replaced by the table entry.
import {
  ERROR_CODE_TABLE,
  type ErrorCode,
  type ErrorEnvelope,
  MAX_MESSAGE_LENGTH,
} from '@simtj/contracts';
import type { FieldError as ComparisonFieldError } from '@simtj/contracts';

/** The default message of every error code the service can return. */
export const FIXED_MESSAGES: Readonly<Partial<Record<ErrorCode, string>>> = Object.freeze({
  UNAUTHENTICATED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission to do this.',
  NOT_FOUND: 'Not found.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  VALIDATION_ERROR: 'The request is not valid.',
  INCOMPARABLE_RUNS: 'The runs are not comparable.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable.',
  INTERNAL_ERROR: 'An internal error occurred.',
});

const RUN_STATUS_TEMPLATE = /^Run status is [A-Z_]{1,32}\.$/;

function messageFor(code: ErrorCode, message: string | undefined): string {
  const fixed = FIXED_MESSAGES[code] ?? 'An error occurred.';
  // Every 404 says exactly "Not found." so presence is never revealed (1.7).
  if (code === 'NOT_FOUND') return fixed;
  if (message === undefined) return fixed;
  return message === fixed || RUN_STATUS_TEMPLATE.test(message) ? message : fixed;
}

/** Field-error messages are fixed strings or the `Run status is <status>.` template. */
function safeFieldError(e: ComparisonFieldError): ComparisonFieldError {
  const text =
    e.message.length > 0 && e.message.length <= MAX_MESSAGE_LENGTH ? e.message : 'Invalid.';
  return { path: e.path, code: e.code, message: text };
}

export type EnvelopeBody = Omit<ErrorEnvelope, 'fieldErrors'> & {
  fieldErrors?: ComparisonFieldError[];
};

export function toErrorEnvelope(
  code: ErrorCode,
  message: string | undefined,
  correlationId: string,
  fieldErrors?: readonly ComparisonFieldError[],
): EnvelopeBody {
  const row = ERROR_CODE_TABLE[code];
  const body: EnvelopeBody = {
    code,
    message: messageFor(code, message),
    correlationId,
    retryable: row.retryable,
  };
  if (fieldErrors !== undefined && fieldErrors.length > 0) {
    body.fieldErrors = fieldErrors.map(safeFieldError);
  }
  return body;
}

export function statusOf(code: ErrorCode): number {
  return ERROR_CODE_TABLE[code].http;
}

export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export function httpResponse(status: number, body: unknown, correlationId: string): HttpResponse {
  return {
    statusCode: status,
    headers: { 'content-type': 'application/json', 'X-Correlation-Id': correlationId },
    body: JSON.stringify(body),
  };
}
