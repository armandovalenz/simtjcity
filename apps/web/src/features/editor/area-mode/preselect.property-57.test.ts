// Feature: 2d-editor, Property 57: preselection returns the lowest listed READY default revision
// (The design document has no entry for this property yet; it is the FOR ALL criterion 27.16.)
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { preselectDemandRevision, type PreselectRevision } from './create-scenario';
const id = fc.stringMatching(/^demand-[a-z0-9]{1,6}$/);
const zoneSetId = fc.constantFrom('zones-a', 'zones-b');
const revision: fc.Arbitrary<PreselectRevision> = fc.record({
  demandRevisionId: id,
  origin: fc.constantFrom('DEFAULT', 'USER', undefined),
  status: fc.constantFrom('READY', 'BUILDING', 'FAILED', 'PENDING', undefined),
  zoneSetRevisionId: fc.option(zoneSetId, { nil: undefined }),
});
describe('Feature: 2d-editor', () => {
  it('Property 57: preselection returns the lowest listed READY default revision of the Active_Zone_Set (Validates: Requirements 27.16)', () => {
    fc.assert(
      fc.property(
        fc.array(revision, { maxLength: 12 }),
        fc.option(zoneSetId, { nil: null }),
        (revisions, active) => {
          const chosen = preselectDemandRevision(revisions, active);
          // Reference model: filter, then take the minimum by code point.
          const eligible = revisions
            .filter(
              (r) =>
                active !== null &&
                r.origin === 'DEFAULT' &&
                (r.status === undefined || r.status === 'READY') &&
                (r.zoneSetRevisionId === undefined || r.zoneSetRevisionId === active),
            )
            .map((r) => r.demandRevisionId)
            .sort();
          expect(chosen).toBe(eligible[0] ?? null);
          // Never a revision that is not listed, not READY or not a default.
          if (chosen !== null) {
            const listed = revisions.filter((r) => r.demandRevisionId === chosen);
            expect(listed.some((r) => r.origin === 'DEFAULT')).toBe(true);
            expect(listed.some((r) => r.status === undefined || r.status === 'READY')).toBe(true);
          }
        },
      ),
    );
  });
  it('returns null without an Active_Zone_Set or a default revision', () => {
    expect(
      preselectDemandRevision([{ demandRevisionId: 'demand-a', origin: 'DEFAULT' }], null),
    ).toBeNull();
    expect(
      preselectDemandRevision([{ demandRevisionId: 'demand-a', origin: 'USER' }], 'zones-a'),
    ).toBeNull();
    expect(preselectDemandRevision([], 'zones-a')).toBeNull();
  });
});
