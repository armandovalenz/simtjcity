// Feature: infrastructure-security, Property 19: Every permission links to a register row
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkRegisterLinks, PLATFORM, type RegisterRow } from '../../lib/register.js';

/**
 * Build the `IR-NNN` id for a 1-based row position, matching the implementation's
 * zero-padded three-digit form. Used both to source known ids and to synthesize
 * unknown ones in the reference.
 */
function requestId(position: number): `IR-${string}` {
  return `IR-${String(position).padStart(3, '0')}`;
}

/**
 * Independent reference: given the set of known row ids and a list of referenced
 * ids, the missing set is every referenced id that is neither `PLATFORM` nor a
 * known row id, returned sorted and de-duplicated. This re-derives the answer
 * without calling the function under test.
 */
function expectedMissing(rowIds: readonly string[], references: readonly string[]): string[] {
  const known = new Set<string>(rowIds);
  const missing = new Set<string>();
  for (const id of references) {
    if (id === PLATFORM) continue;
    if (known.has(id)) continue;
    missing.add(id);
  }
  return [...missing].sort();
}

/**
 * A gap-free list of rows whose `requestId` runs `IR-001`..`IR-00N`. N is drawn
 * from 0..12 so some generated references land on a known id and some do not.
 * Only `requestId` matters to the link checker, so the other cells are constant.
 */
const rowsArb: fc.Arbitrary<RegisterRow[]> = fc.nat({ max: 12 }).map((count) =>
  Array.from(
    { length: count },
    (_unused, index): RegisterRow => ({
      requestId: requestId(index + 1),
      requestingSpec: 'spec',
      resources: 'resources',
      permissions: 'permissions',
      status: 'REQUESTED',
      pr: '—',
    }),
  ),
);

describe('Feature: infrastructure-security', () => {
  it('Property 19: Every permission links to a register row (Validates: Requirements 19.5)', () => {
    fc.assert(
      fc.property(
        rowsArb,
        // A list of referenced ids mixing known ids (IR-001..IR-050), unknown
        // IR-NNN ids, and the PLATFORM sentinel, with duplicates allowed.
        fc.array(
          fc.oneof(
            fc.integer({ min: 1, max: 50 }).map((n) => requestId(n) as string),
            fc.constant(PLATFORM as string),
          ),
          { maxLength: 40 },
        ),
        (rows, references) => {
          const rowIds: string[] = rows.map((row) => row.requestId);
          const result = checkRegisterLinks(rows, references);

          // Matches the independent reference exactly.
          expect(result).toEqual(expectedMissing(rowIds, references));

          // PLATFORM is always treated as linked, so it never appears.
          expect(result).not.toContain(PLATFORM);

          // When every reference is present (or only PLATFORM), nothing is missing.
          const allPresentOrPlatform = references.every(
            (id) => id === PLATFORM || rowIds.includes(id),
          );
          if (allPresentOrPlatform) {
            expect(result).toEqual([]);
          }
        },
      ),
    );
  });
});
