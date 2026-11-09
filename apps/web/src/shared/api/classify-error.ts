// Error-body mapping (Requirements 3.5, 5.6, 5.7, 6.5; design WS-9).
import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  ErrorEnvelopeSchema,
  UuidSchema,
  type ErrorCode,
  type ErrorEnvelope,
} from '@simtj/contracts';
import type { UnknownEnvelope } from './types';

export interface ClassifiedError {
  envelope: ErrorEnvelope | UnknownEnvelope;
  source: 'server' | 'gateway';
}

/** Never shown: the Error_Presenter ignores the server `message`. */
const GATEWAY_MESSAGE = 'Gateway error.';

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 429:
      return 'RATE_LIMITED';
    case 500:
      return 'INTERNAL_ERROR';
    case 502:
    case 503:
    case 504:
      return 'SERVICE_UNAVAILABLE';
    default:
      return 'INTERNAL_ERROR';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const KNOWN_CODES: ReadonlySet<string> = new Set(ERROR_CODES);

/** An envelope-shaped body: string `code`, string `message`, boolean `retryable`. */
function isEnvelopeShaped(body: unknown): body is Record<string, unknown> & { code: string } {
  return (
    isRecord(body) &&
    typeof body['code'] === 'string' &&
    typeof body['message'] === 'string' &&
    typeof body['retryable'] === 'boolean'
  );
}

export function gatewayEnvelope(status: number, correlationId: string): ErrorEnvelope {
  const code = codeForStatus(status);
  return {
    code,
    message: GATEWAY_MESSAGE,
    correlationId,
    retryable: ERROR_CODE_TABLE[code].retryable,
  };
}

export function classifyErrorBody(
  status: number,
  body: unknown,
  requestCorrelationId: string,
): ClassifiedError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) return { envelope: parsed.data, source: 'server' };

  if (isEnvelopeShaped(body) && !KNOWN_CODES.has(body.code)) {
    const bodyId = UuidSchema.safeParse(body['correlationId']);
    return {
      envelope: {
        code: 'UNKNOWN',
        correlationId: bodyId.success ? bodyId.data : requestCorrelationId,
        retryable: false,
      },
      source: 'server',
    };
  }

  return { envelope: gatewayEnvelope(status, requestCorrelationId), source: 'gateway' };
}
