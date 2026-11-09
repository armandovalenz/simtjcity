import {
  FIELD_ERROR_MESSAGES,
  IdempotencyKeySchema,
  MAX_REQUEST_BODY_BYTES,
  type FieldError,
} from '@simtj/contracts';
import { DomainError } from './errors.js';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_KEY_POINTER = '/headers/idempotency-key';

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function fieldError(path: string, code: 'INVALID_FORMAT' | 'REQUIRED'): FieldError {
  return { path, code, message: FIELD_ERROR_MESSAGES[code] };
}

/**
 * The raw request body bytes, after base64 decoding when `isBase64Encoded` is
 * set. The length is compared with `MAX_REQUEST_BODY_BYTES` before any
 * `JSON.parse` (16.3); a longer body gives 413 PAYLOAD_TOO_LARGE. An absent body
 * gives an empty array.
 */
export function readRawBody(
  body: string | undefined | null,
  isBase64Encoded: boolean | undefined,
  maxBytes: number = MAX_REQUEST_BODY_BYTES,
): Uint8Array {
  if (body === undefined || body === null || body === '') return new Uint8Array(0);
  if (isBase64Encoded === true) {
    // Cheap bound first, so an oversized string is never decoded.
    if (Math.ceil(body.length / 4) * 3 > maxBytes + 3) throw new DomainError('PAYLOAD_TOO_LARGE');
    if (body.length % 4 !== 0 || !BASE64.test(body)) {
      throw new DomainError('VALIDATION_ERROR', [fieldError('', 'INVALID_FORMAT')]);
    }
    const bytes = Buffer.from(body, 'base64');
    if (bytes.byteLength > maxBytes) throw new DomainError('PAYLOAD_TOO_LARGE');
    return new Uint8Array(bytes);
  }
  // UTF-8 length is at least the string length and at most three times it.
  if (body.length > maxBytes) throw new DomainError('PAYLOAD_TOO_LARGE');
  const bytes = Buffer.from(body, 'utf8');
  if (bytes.byteLength > maxBytes) throw new DomainError('PAYLOAD_TOO_LARGE');
  return new Uint8Array(bytes);
}

/**
 * Parses the body bytes as JSON. An empty body gives `undefined`. Invalid UTF-8
 * or invalid JSON gives 400 VALIDATION_ERROR with no input echoed.
 */
export function parseJsonBody(bytes: Uint8Array): unknown {
  if (bytes.byteLength === 0) return undefined;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch {
    throw new DomainError('VALIDATION_ERROR', [fieldError('', 'INVALID_FORMAT')]);
  }
}

/**
 * The `Idempotency-Key` header of a POST (12.1): 16 to 128 characters from
 * `[A-Za-z0-9_-]`. Header names match case-insensitively. A missing or malformed
 * value gives 400 VALIDATION_ERROR at `/headers/idempotency-key`.
 */
export function readIdempotencyKey(
  headers: Readonly<Record<string, string | undefined>> | undefined,
): string {
  let value: string | undefined;
  for (const [name, v] of Object.entries(headers ?? {})) {
    if (name.toLowerCase() === IDEMPOTENCY_HEADER) {
      value = v;
      break;
    }
  }
  if (value === undefined) {
    throw new DomainError('VALIDATION_ERROR', [fieldError(IDEMPOTENCY_KEY_POINTER, 'REQUIRED')]);
  }
  const parsed = IdempotencyKeySchema.safeParse(value);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_ERROR', [
      fieldError(IDEMPOTENCY_KEY_POINTER, 'INVALID_FORMAT'),
    ]);
  }
  return parsed.data;
}
