// Bounded schema helpers (Requirements 20.2, 20.3). Every maximum is a named
// Contract_Constant, attached to the schema as `x-simtj-bound` metadata so the
// generated JSON Schema names the constant beside each `maxLength`, `maxItems`
// and `maximum`. Only the type floors 0, 1 and 2 may be literal minimums.

import { z } from 'zod';
import { BOUNDS, type BoundName } from '../constants/bounds.js';

/** JSON Schema keyword naming the Contract_Constant of a bound. */
export const BOUND_META_KEY = 'x-simtj-bound';

/** Literal minimums allowed: type floors, not size limits. */
export type TypeFloor = 0 | 1 | 2;

const TYPE_FLOORS: readonly number[] = [0, 1, 2];

function resolveMin(min: TypeFloor | BoundName): number {
  if (typeof min === 'number') {
    if (!TYPE_FLOORS.includes(min)) {
      throw new RangeError('a literal minimum must be a type floor (0, 1 or 2)');
    }
    return min;
  }
  return BOUNDS[min];
}

function boundMeta(max: BoundName): Record<string, string> {
  return { [BOUND_META_KEY]: max };
}

/** A string of at most `BOUNDS[max]` characters, optionally with a minimum and a pattern. */
export function boundedString(
  max: BoundName,
  opts: { min?: TypeFloor | BoundName; pattern?: RegExp } = {},
): z.ZodString {
  let schema = z.string().max(BOUNDS[max]);
  if (opts.min !== undefined) schema = schema.min(resolveMin(opts.min));
  if (opts.pattern !== undefined) schema = schema.regex(opts.pattern);
  return schema.meta(boundMeta(max));
}

/** An array of at most `BOUNDS[max]` items and at least `min` (a type floor). */
export function boundedArray<T extends z.ZodType>(
  item: T,
  max: BoundName,
  min: TypeFloor = 0,
): z.ZodArray<T> {
  let schema = z.array(item).max(BOUNDS[max]);
  if (min > 0) schema = schema.min(resolveMin(min));
  return schema.meta(boundMeta(max));
}

/** A safe integer in `[min, BOUNDS[max]]`. */
export function boundedInt(min: TypeFloor | BoundName, max: BoundName): z.ZodInt {
  return z.int().min(resolveMin(min)).max(BOUNDS[max]).meta(boundMeta(max));
}

/** A finite number in `[min, BOUNDS[max]]`. Zod 4 numbers reject NaN and ±Infinity. */
export function boundedNumber(min: TypeFloor | BoundName, max: BoundName): z.ZodNumber {
  return z.number().min(resolveMin(min)).max(BOUNDS[max]).meta(boundMeta(max));
}
