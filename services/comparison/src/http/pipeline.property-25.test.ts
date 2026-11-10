// Feature: scenario-comparison, Property 25: The correlation ID is reused only when valid
import { UUID_PATTERN } from '@simtj/contracts';
import { uuidArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveCorrelationId } from './pipeline.js';

describe('Property 25: The correlation ID is reused only when valid', () => {
  it('Validates: Requirements 12.2', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          uuidArbitrary,
          uuidArbitrary.map((u) => u.toUpperCase()),
          fc.constant(undefined),
        ),
        uuidArbitrary,
        (header, fresh) => {
          const out = resolveCorrelationId(header, { uuid: () => fresh });
          expect(UUID_PATTERN.test(out)).toBe(true);
          if (header !== undefined && UUID_PATTERN.test(header)) expect(out).toBe(header);
          else expect(out).toBe(fresh);
        },
      ),
    );
  });
});
