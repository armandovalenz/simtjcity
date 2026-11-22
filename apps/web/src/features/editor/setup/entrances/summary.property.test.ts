// @vitest-environment node
// Property: the entrances summary counts agree with the roads' choices, for any places and any marks
// (the "{marked} of {total} roads marked · {enters} entrances, {leaves} exits" line). Validates the
// summary rule of the modal-lists change; scenario-setup-ux R5.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PlaceVM } from '../model/types';
import { choiceOf } from './choice';
import { filterPlaces, summarizeEntrances } from './summary';

const direction = fc.constantFrom('SOURCE' as const, 'SINK' as const, 'BOTH' as const, null);
const placeArb = (index: number): fc.Arbitrary<PlaceVM> =>
  fc
    .tuple(
      fc.constantFrom('INTERNAL' as const, 'SURROUNDING' as const),
      fc.array(direction, { maxLength: 6 }),
    )
    .map(([kind, marks]) => ({
      zoneId: `zone-${String(index)}`,
      name: `Place ${String(index)}`,
      kind,
      gateways: marks.map((d, k) => ({
        edgeId: `e${String(index)}-${String(k)}`,
        zoneId: `zone-${String(index)}`,
        direction: d,
      })),
    }));
const placesArb = fc
  .integer({ min: 0, max: 5 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => placeArb(i))));

describe('entrances summary', () => {
  it('Property 1: marked, enters and leaves match the roads of the outside places. Validates: R5', () => {
    fc.assert(
      fc.property(placesArb, (places) => {
        const s = summarizeEntrances(places, []);
        const roads = places.filter((p) => p.kind === 'SURROUNDING').flatMap((p) => p.gateways);
        expect(s.total).toBe(roads.length);
        expect(s.marked).toBe(roads.filter((g) => choiceOf(g.direction) !== 'none').length);
        expect(s.enters).toBe(
          roads.filter((g) => g.direction === 'SOURCE' || g.direction === 'BOTH').length,
        );
        expect(s.leaves).toBe(
          roads.filter((g) => g.direction === 'SINK' || g.direction === 'BOTH').length,
        );
        expect(s.marked).toBeLessThanOrEqual(s.total);
        expect(s.enters).toBeLessThanOrEqual(s.marked);
        expect(s.leaves).toBeLessThanOrEqual(s.marked);
        expect(s.enters + s.leaves).toBeGreaterThanOrEqual(s.marked);
      }),
    );
  });
  it('Property 2: an empty filter keeps every place; a filter never invents roads', () => {
    fc.assert(
      fc.property(placesArb, fc.string({ maxLength: 4 }), fc.boolean(), (places, query, only) => {
        const all = new Set(places.map((p) => p.zoneId));
        expect(filterPlaces(places, '', false, all, (id) => id)).toEqual(places);
        const out = filterPlaces(places, query, only, all, (id) => id);
        for (const p of out) {
          const source = places.find((x) => x.zoneId === p.zoneId);
          expect(source).toBeDefined();
          for (const g of p.gateways) expect(source?.gateways).toContainEqual(g);
        }
      }),
    );
  });
  it('table: two outside places, one with an entrance and an exit, one unmarked', () => {
    const places: PlaceVM[] = [
      {
        zoneId: 'a',
        name: 'A',
        kind: 'SURROUNDING',
        gateways: [
          { edgeId: 'e1', zoneId: 'a', direction: 'SOURCE' },
          { edgeId: 'e2', zoneId: 'a', direction: 'SINK' },
        ],
      },
      {
        zoneId: 'b',
        name: 'B',
        kind: 'SURROUNDING',
        gateways: [{ edgeId: 'e3', zoneId: 'b', direction: null }],
      },
      { zoneId: 'c', name: 'C', kind: 'INTERNAL', gateways: [] },
    ];
    expect(summarizeEntrances(places, [])).toMatchObject({
      places: 2,
      total: 3,
      marked: 2,
      enters: 1,
      leaves: 1,
      problems: [],
    });
  });
});
