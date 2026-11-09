// HTTP edge of the Run_Api: the event subset the handlers read, correlation ID, header and
// body checks (pipeline steps 1 and 3), and Error_Envelope responses built only through
// `toSafeEnvelope` (Requirements 1.2, 1.3, 15.1, 15.4).
import { randomUUID } from 'node:crypto';
import {
  IDEMPOTENCY_KEY_PATTERN,
  UuidSchema,
  parseContract,
  type ContractName,
  type ContractOf,
  type FieldError,
} from '@simtj/contracts';
import { SimulationError, httpStatusOf, toSafeEnvelope } from '../errors/safe-error.js';

/** The subset of `APIGatewayProxyEventV2` the Run_Api reads. */
export interface ApiEvent {
  readonly routeKey?: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly pathParameters?: Readonly<Record<string, string | undefined>>;
  readonly queryStringParameters?: Readonly<Record<string, string | undefined>>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
  readonly requestContext?: {
    readonly requestId?: string;
    readonly authorizer?: {
      readonly jwt?: { readonly claims?: Readonly<Record<string, unknown>> };
    };
  };
}

/** The subset of `APIGatewayProxyStructuredResultV2` the Run_Api returns. */
export interface HttpResult {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export const CORRELATION_HEADER = 'X-Correlation-Id';
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
/** Largest request body the Run_Api reads: a `CreateRunRequest` is far smaller. */
export const MAX_BODY_BYTES = 16_384;

function header(
  headers: Readonly<Record<string, string | undefined>> | undefined,
  name: string,
): string | undefined {
  if (headers === undefined) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** Step 1: the `X-Correlation-Id` header when it is a contract UUID, else a new UUID v4. */
export function resolveCorrelationId(
  headers: Readonly<Record<string, string | undefined>> | undefined,
  generate: () => string = randomUUID,
): string {
  const parsed = UuidSchema.safeParse(header(headers, CORRELATION_HEADER));
  return parsed.success ? parsed.data : generate();
}

const fieldError = (path: string, message: string): FieldError => ({
  path,
  code: 'INVALID_FORMAT',
  message,
});

/** Step 3: `Idempotency-Key`, 16 to 128 characters of `[A-Za-z0-9_-]`. */
export function readIdempotencyKey(
  headers: Readonly<Record<string, string | undefined>> | undefined,
): string {
  const value = header(headers, IDEMPOTENCY_HEADER);
  if (value === undefined || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      fieldError(
        `/headers/${IDEMPOTENCY_HEADER}`,
        'The Idempotency-Key must be 16 to 128 characters of letters, digits, "_" or "-".',
      ),
    ]);
  }
  return value;
}

/** Step 3: the JSON body, checked against a registered contract. */
export function parseBody<N extends ContractName>(event: ApiEvent, contract: N): ContractOf<N> {
  const raw = event.body;
  if (raw === undefined || raw === null || raw === '') {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      fieldError('', 'A request body is required.'),
    ]);
  }
  const text = event.isBase64Encoded === true ? Buffer.from(raw, 'base64').toString('utf8') : raw;
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      fieldError('', 'The request body is too large.'),
    ]);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', [
      fieldError('', 'The request body is not valid JSON.'),
    ]);
  }
  const parsed = parseContract(contract, json);
  if (!parsed.ok) {
    throw new SimulationError('VALIDATION_ERROR', 'VALIDATION', parsed.issues.fieldErrors);
  }
  return parsed.value;
}

function baseHeaders(correlationId: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    [CORRELATION_HEADER]: correlationId,
  };
}

export function jsonResponse(status: number, body: unknown, correlationId: string): HttpResult {
  return { statusCode: status, headers: baseHeaders(correlationId), body: JSON.stringify(body) };
}

/** An Error_Envelope response for any thrown value; status from `ERROR_CODE_TABLE`. */
export function errorResponse(error: unknown, correlationId: string): HttpResult {
  const envelope = toSafeEnvelope(error, correlationId);
  return {
    statusCode:
      error instanceof SimulationError &&
      error.code === envelope.code &&
      error.httpStatus !== undefined
        ? error.httpStatus
        : httpStatusOf(envelope.code),
    headers: baseHeaders(correlationId),
    body: JSON.stringify(envelope),
  };
}
