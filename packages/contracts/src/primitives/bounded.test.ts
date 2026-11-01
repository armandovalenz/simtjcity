import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import {
  BOUND_META_KEY,
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedString,
  type TypeFloor,
} from './bounded.js';

describe('bounded helpers', () => {
  it('boundedString enforces the constant and names it in JSON Schema', () => {
    const s = boundedString('MAX_NAME_LENGTH', { min: 1 });
    expect(s.safeParse('a'.repeat(BOUNDS.MAX_NAME_LENGTH)).success).toBe(true);
    expect(s.safeParse('a'.repeat(BOUNDS.MAX_NAME_LENGTH + 1)).success).toBe(false);
    expect(s.safeParse('').success).toBe(false);
    expect(z.toJSONSchema(s)).toMatchObject({
      maxLength: 120,
      minLength: 1,
      [BOUND_META_KEY]: 'MAX_NAME_LENGTH',
    });
  });

  it('boundedString accepts a named minimum and a pattern', () => {
    const s = boundedString('MAX_IDEMPOTENCY_KEY_LENGTH', {
      min: 'MIN_IDEMPOTENCY_KEY_LENGTH',
      pattern: /^[a-z]+$/,
    });
    expect(s.safeParse('a'.repeat(16)).success).toBe(true);
    expect(s.safeParse('a'.repeat(15)).success).toBe(false);
    expect(s.safeParse('A'.repeat(16)).success).toBe(false);
  });

  it('boundedArray enforces max and a floor minimum', () => {
    const a = boundedArray(z.int(), 'MAX_COMPARISON_RUNS', 1);
    expect(a.safeParse([1, 2, 3, 4]).success).toBe(true);
    expect(a.safeParse([1, 2, 3, 4, 5]).success).toBe(false);
    expect(a.safeParse([]).success).toBe(false);
    expect(z.toJSONSchema(a)).toMatchObject({
      maxItems: 4,
      [BOUND_META_KEY]: 'MAX_COMPARISON_RUNS',
    });
  });

  it('boundedInt rejects non-integers and out-of-range values', () => {
    const i = boundedInt('MIN_SIGNAL_PHASE_SECONDS', 'MAX_SIGNAL_PHASE_SECONDS');
    expect(i.safeParse(1).success).toBe(true);
    expect(i.safeParse(300).success).toBe(true);
    expect(i.safeParse(0).success).toBe(false);
    expect(i.safeParse(301).success).toBe(false);
    expect(i.safeParse(1.5).success).toBe(false);
    expect(z.toJSONSchema(i)).toMatchObject({
      maximum: 300,
      [BOUND_META_KEY]: 'MAX_SIGNAL_PHASE_SECONDS',
    });
  });

  it('boundedNumber accepts only finite numbers', () => {
    const n = boundedNumber(0, 'MAX_METRIC_VALUE');
    expect(n.safeParse(0.5).success).toBe(true);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1e13]) {
      expect(n.safeParse(bad).success).toBe(false);
    }
  });

  it('rejects a literal minimum that is not a type floor', () => {
    expect(() => boundedInt(5 as TypeFloor, 'MAX_SEED')).toThrow(RangeError);
  });
});

// DC-21: String_Length is Unicode code points (20.9, 20.11). The pinned Zod
// counts code points in `min`/`max`; if an upgrade changes the unit, this fails.
describe("Zod's string length unit (DC-21)", () => {
  const TRAFFIC_LIGHT = '\u{1F6A6}';

  it('counts a surrogate pair as one code point', () => {
    const s = z.string().max(500);
    const pairs = TRAFFIC_LIGHT.repeat(300);
    expect(pairs.length).toBe(600);
    expect(Array.from(pairs).length).toBe(300);
    expect(s.safeParse(pairs).success).toBe(true);
    expect(s.safeParse('x'.repeat(500) + TRAFFIC_LIGHT).success).toBe(false);
  });
});
