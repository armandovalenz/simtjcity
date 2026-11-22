// @vitest-environment node
// Property: the Places summary counts split the draft into inside and outside, and the problems name
// exactly the places that block saving or cannot be used yet.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { placeProblems, summarizePlaces } from './place-summary';
import type { ZoneDraft, ZoneDraftZone } from './zone-draft';

const zoneArb = (i: number): fc.Arbitrary<ZoneDraftZone> =>
  fc
    .tuple(
      fc.constantFrom('INTERNAL' as const, 'SURROUNDING' as const),
      fc.string({ maxLength: 4 }),
      fc.array(fc.string({ minLength: 1, maxLength: 3 }), { maxLength: 3 }),
    )
    .map(([kind, name, gatewayEdgeIds]) => ({
      zoneId: `z${String(i)}`,
      name,
      kind,
      vertices: [],
      gatewayEdgeIds,
    }));
const draftArb: fc.Arbitrary<ZoneDraft> = fc
  .integer({ min: 0, max: 6 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => zoneArb(i))))
  .map((zones) => ({ parentZoneSetRevisionId: null, zones }));

describe('places summary', () => {
  it('Property 1: inside plus outside is the count; problems are a subset of the places', () => {
    fc.assert(
      fc.property(draftArb, (draft) => {
        const s = summarizePlaces(draft);
        expect(s.inside + s.outside).toBe(s.count);
        expect(s.count).toBe(draft.zones.length);
        const problems = placeProblems(draft);
        for (const p of problems) {
          const zone = draft.zones.find((z) => z.zoneId === p.zoneId);
          expect(zone).toBeDefined();
          if (p.kind === 'noName') expect(zone?.name.trim()).toBe('');
          else expect(zone?.kind).toBe('SURROUNDING');
        }
        expect(problems.filter((p) => p.kind === 'noName')).toHaveLength(
          draft.zones.filter((z) => z.name.trim() === '').length,
        );
      }),
    );
  });
  it('table: one unnamed place and one outside place without a road', () => {
    const draft: ZoneDraft = {
      parentZoneSetRevisionId: null,
      zones: [
        { zoneId: 'a', name: ' ', kind: 'INTERNAL', vertices: [], gatewayEdgeIds: [] },
        { zoneId: 'b', name: 'B', kind: 'SURROUNDING', vertices: [], gatewayEdgeIds: [] },
      ],
    };
    expect(summarizePlaces(draft)).toEqual({ count: 2, inside: 1, outside: 1 });
    expect(placeProblems(draft)).toEqual([
      { kind: 'noName', zoneId: 'a' },
      { kind: 'noRoads', zoneId: 'b', name: 'B' },
    ]);
  });
});
