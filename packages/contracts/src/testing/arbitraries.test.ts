import { describe, expect, it } from 'vitest';
import { UtcTimestampSchema } from '../primitives/time.js';
import { utcTimestampArbitrary } from './arbitraries.js';
import fc from 'fast-check';

// Regression: under fast-check 4.10.2, fc.date can yield an Invalid Date whose
// .toISOString() throws `RangeError: Invalid time value`, crashing every
// property that consumes the shared arbitraries. utcTimestampArbitrary now
// passes `noInvalidDate: true` so sampling never produces an Invalid Date.
describe('utcTimestampArbitrary', () => {
  it('samples 1000 values without throwing', () => {
    expect(() => fc.sample(utcTimestampArbitrary, 1000)).not.toThrow();
  });

  it('produces only values accepted by UtcTimestampSchema', () => {
    const samples = fc.sample(utcTimestampArbitrary, 1000);
    for (const sample of samples) {
      expect(UtcTimestampSchema.safeParse(sample).success).toBe(true);
    }
  });
});
