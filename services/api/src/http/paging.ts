// Shared paging helpers for every list route (8.5, 22.10): the limit bounds of a
// route and the conversion between a DynamoDB `LastEvaluatedKey` and the opaque
// cursor of `cursor.ts`.
import { FIELD_ERROR_MESSAGES, type FieldError } from '@simtj/contracts';
import type { Key } from '../ports/types.js';
import { encodeCursor, type CursorExpectation } from './cursor.js';
import { DomainError } from './errors.js';

export interface LimitBounds {
  readonly default: number;
  readonly max: number;
}

/** `GET /projects`: 1 to 50, default 20 (8.5). */
export const PROJECT_LIST_LIMITS: LimitBounds = Object.freeze({ default: 20, max: 50 });
/** `GET …/members`: 1 to 100, default 50 (22.10). */
export const MEMBER_LIST_LIMITS: LimitBounds = Object.freeze({ default: 50, max: 100 });

/**
 * The page size of a request. The query Contract already bounds `limit` at
 * `MAX_PAGE_LIMIT`; a route that allows less rejects the excess here.
 */
export function resolveLimit(requested: number | undefined, bounds: LimitBounds): number {
  const limit = requested ?? bounds.default;
  if (limit < 1 || limit > bounds.max) {
    const fieldError: FieldError = {
      path: '/limit',
      code: 'OUT_OF_RANGE',
      message: FIELD_ERROR_MESSAGES.OUT_OF_RANGE,
    };
    throw new DomainError('VALIDATION_ERROR', [fieldError]);
  }
  return limit;
}

/** A `LastEvaluatedKey` as the string record a cursor carries. */
export function lastKeyToRecord(lastKey: Key): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(lastKey as unknown as Record<string, unknown>)) {
    if (typeof value !== 'string') throw new TypeError('last key attribute is not a string');
    out[name] = value;
  }
  return out;
}

/** `null` on the last page, otherwise the cursor of `lastKey` for this caller and partition. */
export function nextCursorOf(
  lastKey: Key | undefined,
  scope: Pick<CursorExpectation, 'sub' | 'partition'>,
): string | null {
  if (lastKey === undefined) return null;
  return encodeCursor({ ...scope, lastKey: lastKeyToRecord(lastKey) });
}

/** The decoded cursor as a `Key` (plus index attributes) for `Db.query`'s `startKey`. */
export function asStartKey(lastKey: Readonly<Record<string, string>>): Key {
  return lastKey as unknown as Key;
}
