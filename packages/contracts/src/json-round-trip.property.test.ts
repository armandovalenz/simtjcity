import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

type PlainValue = string | number | boolean | null;

const plainObject = fc.dictionary(
  fc.string(),
  fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
  { noNullPrototype: true },
);

describe('Feature: repo-scaffold', () => {
  it('Property 0: JSON round-trip preserves plain objects (Validates: Requirements 7.5)', () => {
    expect(fc.readConfigureGlobal().numRuns).toBe(100);
    fc.assert(
      fc.property(plainObject, (value: Record<string, PlainValue>) => {
        expect(JSON.parse(JSON.stringify(value))).toEqual(value);
      }),
    );
  });
});
