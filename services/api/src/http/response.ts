import type { ContractIssues, ErrorCode } from '@simtj/contracts';
import { CORRELATION_HEADER } from './correlation.js';
import { httpStatus, toErrorEnvelope } from './errors.js';

/** The subset of `APIGatewayProxyStructuredResultV2` this service returns. */
export interface HttpResult {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

function baseHeaders(correlationId: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    [CORRELATION_HEADER]: correlationId,
  };
}

/** A success response. The body must already be validated against its Contract. */
export function jsonResponse(status: number, body: unknown, correlationId: string): HttpResult {
  return { statusCode: status, headers: baseHeaders(correlationId), body: JSON.stringify(body) };
}

/** A success response with no body, such as 204. */
export function emptyResponse(status: number, correlationId: string): HttpResult {
  return { statusCode: status, headers: baseHeaders(correlationId) };
}

/**
 * An error response: status from `ERROR_CODE_TABLE`, body an Error_Envelope whose
 * `correlationId` equals the response header (18.2).
 */
export function errorResponse(
  issues: ContractIssues | ErrorCode,
  correlationId: string,
  message?: string,
): HttpResult {
  const envelope = toErrorEnvelope(issues, correlationId, message);
  return {
    statusCode: httpStatus(envelope.code),
    headers: baseHeaders(correlationId),
    body: JSON.stringify(envelope),
  };
}
