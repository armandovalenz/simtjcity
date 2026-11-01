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

/** Fixed message of the well-formedness check; it never contains the input. */
export const NOT_WELL_FORMED_MESSAGE = 'Text contains an unpaired surrogate.';

/**
 * The base of every Contract string (DC-24, 20.12): a Zod string whose first
 * check rejects a string that is not a Well_Formed_String (an unpaired UTF-16
 * surrogate). The refinement aborts, so the pinned Zod skips every later check
 * on the value, including the length checks that run under a `when` guard, and
 * the only issue is `INVALID_TYPE` at the field's path, as Pydantic reports
 * only `string_unicode`. The issue uses the refinement params shape, so the
 * adapter maps it without a special case.
 *
 * This is the one place in `src` that calls Zod's `string()` constructor; a
 * source check enforces it. Add `.max()`, `.min()` and `.regex()` after it.
 */
export function contractString(): z.ZodString {
  return z.string().refine((s) => s.isWellFormed(), {
    abort: true,
    params: { fieldCode: 'INVALID_TYPE' },
    message: NOT_WELL_FORMED_MESSAGE,
  });
}

/** A string of at most `BOUNDS[max]` characters, optionally with a minimum and a pattern. */
export function boundedString(
  max: BoundName,
  opts: { min?: TypeFloor | BoundName; pattern?: RegExp } = {},
): z.ZodString {
  let schema = contractString().max(BOUNDS[max]);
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

/**
 * A safe integer at least `min` and at most `Number.MAX_SAFE_INTEGER`, the
 * implicit ceiling Zod `z.int()` already emits. No `x-simtj-bound` is attached:
 * the generated `maximum` is the implicit safe-integer range that the bound
 * check accepts without a named constant (20.2). Used for `sequence`, whose
 * Contract_Constant `MAX_EVENT_SEQUENCE` is `MAX_SAFE_INTEGER`, and any other
 * non-negative counter bounded only by the safe-integer range.
 */
export function boundedSafeInt(min: TypeFloor | BoundName): z.ZodInt {
  return z.int().min(resolveMin(min));
}

/** A finite number in `[min, BOUNDS[max]]`. Zod 4 numbers reject NaN and ±Infinity. */
export function boundedNumber(min: TypeFloor | BoundName, max: BoundName): z.ZodNumber {
  return z.number().min(resolveMin(min)).max(BOUNDS[max]).meta(boundMeta(max));
}

/**
 * A finite number in `[min, BOUNDS[max])`: the maximum is exclusive. The
 * generated JSON Schema emits `exclusiveMaximum: BOUNDS[max]`, which the bound
 * check accepts because the `x-simtj-bound` metadata names the constant (20.2).
 * Used for `headingDeg`, a compass bearing in [0, 360).
 */
export function boundedNumberExclusiveMax(min: TypeFloor | BoundName, max: BoundName): z.ZodNumber {
  return z.number().min(resolveMin(min)).lt(BOUNDS[max]).meta(boundMeta(max));
}

/**
 * A finite number in `(0, BOUNDS[max]]`: the minimum 0 is exclusive. The
 * generated JSON Schema emits `exclusiveMinimum: 0` and `maximum: BOUNDS[max]`;
 * only the maximum carries an `x-simtj-bound`, which is all 20.2 requires (it
 * applies to maxima, not to a literal exclusive floor of 0). Used for
 * `sampleIntervalSeconds`, which is positive and at most MAX_SAMPLE_INTERVAL_SECONDS.
 */
export function boundedPositiveNumber(max: BoundName): z.ZodNumber {
  return z.number().gt(0).max(BOUNDS[max]).meta(boundMeta(max));
}
