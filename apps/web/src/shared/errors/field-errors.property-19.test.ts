import { FIELD_ERROR_ENTRY_CODES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { presentError } from './present-error';

const PATHS = ['', '/name', '/email', '/a/b', '/items/0/id'] as const;

const fieldError = fc.record({
  path: fc.constantFrom(...PATHS),
  code: fc.constantFrom(...FIELD_ERROR_ENTRY_CODES),
  message: fc.string({ maxLength: 40 }),
});

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 19: Field errors are placed or listed, never lost
  it('Property 19: Field errors are placed or listed, never lost (Validates: Requirements 6.4)', () => {
    fc.assert(
      fc.property(
        fc.array(fieldError, { maxLength: 12 }),
        fc.subarray([...PATHS]),
        fc.uuid({ version: 4 }),
        (fieldErrors, known, correlationId) => {
          const knownSet = new Set<string>(known);
          const presented = presentError(
            {
              code: 'VALIDATION_ERROR',
              message: 'x',
              correlationId,
              retryable: false,
              fieldErrors,
            },
            knownSet,
          );
          // Nothing lost, nothing invented.
          expect(presented.placedFieldErrors.length + presented.unplacedFieldErrors.length).toBe(
            fieldErrors.length,
          );
          // Placed exactly when an input with that path exists; input order kept in each group.
          expect(presented.placedFieldErrors.map((f) => f.path)).toEqual(
            fieldErrors.filter((f) => knownSet.has(f.path)).map((f) => f.path),
          );
          expect(presented.unplacedFieldErrors.map((f) => f.path)).toEqual(
            fieldErrors.filter((f) => !knownSet.has(f.path)).map((f) => f.path),
          );
          for (const f of [...presented.placedFieldErrors, ...presented.unplacedFieldErrors]) {
            expect(f.messageKey.startsWith('fieldErrors.')).toBe(true);
          }
        },
      ),
    );
  });
});
