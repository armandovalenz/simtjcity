// One wrapper for every Run_Api route: it resolves the correlation ID, runs the route, and
// turns any thrown value into an Error_Envelope. The log line for a failure holds the
// route, the status and a failure category, never the error text (Requirement 15.5).
import { StoredContractError } from './admission.js';
import { SimulationError } from '../errors/safe-error.js';
import type { Logger } from '../ports/logger.js';
import { errorResponse, resolveCorrelationId, type ApiEvent, type HttpResult } from './http.js';

export interface RequestContext {
  readonly event: ApiEvent;
  readonly correlationId: string;
  readonly requestId: string;
  readonly routeKey: string;
}

function failureCategory(error: unknown): string {
  if (error instanceof SimulationError) return error.code;
  if (error instanceof StoredContractError) return 'STORED_CONTRACT';
  return 'UNEXPECTED';
}

export async function respond(
  log: Logger,
  event: ApiEvent,
  routeKey: string,
  route: (ctx: RequestContext) => Promise<HttpResult>,
): Promise<HttpResult> {
  const correlationId = resolveCorrelationId(event.headers);
  const requestId = event.requestContext?.requestId ?? correlationId;
  try {
    return await route({ event, correlationId, requestId, routeKey });
  } catch (error) {
    const result = errorResponse(error, correlationId);
    // 4xx outcomes are expected; only a 5xx is logged as an error.
    const level = result.statusCode >= 500 ? 'error' : 'info';
    log[level]('REQUEST_FAILED', {
      requestId,
      correlationId,
      routeKey,
      httpStatus: result.statusCode,
      failureCategory: failureCategory(error),
    });
    return result;
  }
}
