import { FIELD_ERROR_MESSAGES, MAX_CURSOR_LENGTH, type FieldError } from '@simtj/contracts';
import { DomainError } from './errors.js';

export const CURSOR_POINTER = '/cursor';
const CURSOR_VERSION = 1;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** What a cursor carries: the caller, the queried partition and the last key. */
export interface CursorPayload {
  readonly sub: string;
  readonly partition: string;
  readonly lastKey: Readonly<Record<string, string>>;
}

/** What a route expects back from a cursor (8.5). */
export interface CursorExpectation {
  readonly sub: string;
  readonly partition: string;
  /** One pattern per `lastKey` attribute; the attribute set must match exactly. */
  readonly lastKeyPatterns: Readonly<Record<string, RegExp>>;
}

function invalid(): DomainError {
  const fieldError: FieldError = {
    path: CURSOR_POINTER,
    code: 'INVALID_FORMAT',
    message: FIELD_ERROR_MESSAGES.INVALID_FORMAT,
  };
  return new DomainError('VALIDATION_ERROR', [fieldError]);
}

function toBase64Url(json: string): string {
  return Buffer.from(json, 'utf8').toString('base64url');
}

/** Encodes `{ v: 1, sub, partition, lastKey }` as base64url JSON. */
export function encodeCursor(payload: CursorPayload): string {
  const token = toBase64Url(
    JSON.stringify({
      v: CURSOR_VERSION,
      sub: payload.sub,
      partition: payload.partition,
      lastKey: payload.lastKey,
    }),
  );
  if (token.length > MAX_CURSOR_LENGTH) {
    // Server-side invariant, not a client error.
    throw new DomainError('INTERNAL_ERROR');
  }
  return token;
}

/**
 * Decodes and checks a cursor: canonical base64url, length within
 * `MAX_CURSOR_LENGTH`, a JSON object with exactly `v`, `sub`, `partition` and
 * `lastKey`, `v` equal to 1, `sub` equal to the caller, `partition` equal to the
 * route's partition, and every `lastKey` attribute present, a string and
 * matching its pattern, with no extra attributes. Any mismatch gives
 * 400 VALIDATION_ERROR (8.5). Returns the `lastKey` to resume from.
 */
export function decodeCursor(
  token: string,
  expected: CursorExpectation,
): Readonly<Record<string, string>> {
  if (token.length === 0 || token.length > MAX_CURSOR_LENGTH || !BASE64URL.test(token)) {
    throw invalid();
  }
  const bytes = Buffer.from(token, 'base64url');
  // Reject non-canonical encodings so one cursor has one spelling.
  if (bytes.toString('base64url') !== token) throw invalid();

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw invalid();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalid();
  const obj = parsed as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  if (keys.join(',') !== 'lastKey,partition,sub,v') throw invalid();
  if (obj['v'] !== CURSOR_VERSION) throw invalid();
  if (obj['sub'] !== expected.sub) throw invalid();
  if (obj['partition'] !== expected.partition) throw invalid();

  const lastKey = obj['lastKey'];
  if (typeof lastKey !== 'object' || lastKey === null || Array.isArray(lastKey)) throw invalid();
  const entries = Object.entries(lastKey as Record<string, unknown>);
  const patternNames = Object.keys(expected.lastKeyPatterns);
  if (entries.length !== patternNames.length) throw invalid();
  const result: Record<string, string> = {};
  for (const [name, value] of entries) {
    const pattern = expected.lastKeyPatterns[name];
    if (pattern === undefined || typeof value !== 'string' || !pattern.test(value)) {
      throw invalid();
    }
    result[name] = value;
  }
  return result;
}
