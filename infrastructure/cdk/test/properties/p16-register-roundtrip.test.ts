// Feature: infrastructure-security, Property 16: Request_Register round trip
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  parseRegister,
  renderRegister,
  REGISTER_STATUSES,
  type RegisterRow,
} from '../../lib/register.js';

/**
 * Build the `IR-NNN` id for a 1-based row position, matching the implementation's
 * zero-padded three-digit form. The reference uses it to assign a gap-free
 * `IR-001`, `IR-002`, … sequence independently of the function under test.
 */
function requestId(position: number): `IR-${string}` {
  return `IR-${String(position).padStart(3, '0')}`;
}

// Cell text that is free of the two characters the table cannot carry: `|` (the
// column delimiter) and any newline. Leading/trailing spaces are excluded too,
// since the parser trims cells and would not round-trip them.
const cellArb = fc
  .string({ unit: 'grapheme', maxLength: 12 })
  .filter((s) => !/[|\r\n]/.test(s))
  .map((s) => s.trim())
  .filter((s) => s.length > 0 && s === s.trim());

const statusArb = fc.constantFrom(...REGISTER_STATUSES);

// `pr` is either the em-dash sentinel or `#` followed by a run of digits.
const prArb = fc.oneof(
  fc.constant('—' as const),
  fc.nat({ max: 99999 }).map((n) => `#${String(n)}` as `#${number}`),
);

/**
 * A valid, gap-free list of rows: a count N, then rows whose `requestId` runs
 * `IR-001`..`IR-00N` in order, with random free-text cells, a status drawn from
 * the five allowed values, and a valid `pr`. This is exactly the row shape
 * `parseRegister`/`renderRegister` accept, so the round trip is the identity.
 */
const rowsArb: fc.Arbitrary<RegisterRow[]> = fc
  .array(
    fc.record({
      requestingSpec: cellArb,
      resources: cellArb,
      permissions: cellArb,
      status: statusArb,
      pr: prArb,
    }),
    { maxLength: 20 },
  )
  .map((partials) =>
    partials.map(
      (partial, index): RegisterRow => ({
        requestId: requestId(index + 1),
        ...partial,
      }),
    ),
  );

describe('Feature: infrastructure-security', () => {
  it('Property 16: Request_Register round trip (Validates: Requirements 19.1)', () => {
    fc.assert(
      fc.property(rowsArb, (rows) => {
        // The reference is the identity on the generated rows: rendering then
        // parsing must return structurally equal rows, with none added or lost.
        const roundTripped = parseRegister(renderRegister(rows));
        expect(roundTripped).toEqual(rows);
      }),
    );
  });
});
