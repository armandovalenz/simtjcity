import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { OdCell } from '@simtj/contracts';
import { odKey, type PlaceVM } from './model/types';
import { BASE_VEHICLES_PER_HOUR, STARTER_CAP_SHARE, starterCells } from './starter-values';
const gw = (zoneId: string, n: number): PlaceVM['gateways'] =>
  Array.from({ length: n }, (_, i) => ({
    edgeId: `${zoneId}-e${String(i)}`,
    zoneId,
    roadName: 'x',
    direction: null,
  }));
const place = (zoneId: string, kind: PlaceVM['kind'], gateways: number): PlaceVM => ({
  zoneId,
  name: zoneId,
  kind,
  gateways: gw(zoneId, gateways),
});
const places: PlaceVM[] = [
  place('inside', 'INTERNAL', 0),
  place('west', 'SURROUNDING', 3),
  place('north', 'SURROUNDING', 1),
  place('east', 'SURROUNDING', 2),
];
const total = (cells: readonly OdCell[], hours: number): number =>
  cells.reduce((n, c) => n + c.vehiclesPerHour * hours, 0);
describe('starterCells (R6.5, R6.6)', () => {
  it('fills passenger cells for outside<->inside pairs plus through traffic between the two busiest outside places', () => {
    const cells = starterCells({ places, cells: [], edited: new Set(), maxTrips: 1e9, hours: 3 });
    expect(cells.every((c) => c.vehicleClass === 'passenger')).toBe(true);
    const pairs = cells.map((c) => `${c.originZoneId}>${c.destinationZoneId}`).sort();
    expect(pairs).toEqual(
      [
        'inside>east',
        'inside>north',
        'inside>west',
        'east>inside',
        'north>inside',
        'west>inside',
        'west>east',
        'east>west',
      ].sort(),
    );
    const west = cells.find((c) => c.originZoneId === 'west' && c.destinationZoneId === 'inside');
    expect(west?.vehiclesPerHour).toBe(BASE_VEHICLES_PER_HOUR * 3);
  });
  it('is deterministic and independent of the order of the places', () => {
    const a = starterCells({ places, cells: [], edited: new Set(), maxTrips: 1e9, hours: 3 });
    const b = starterCells({
      places: [...places].reverse(),
      cells: [],
      edited: new Set(),
      maxTrips: 1e9,
      hours: 3,
    });
    expect(b).toEqual(a);
  });
  it('never touches a cell the user edited, and adds no starter cell on its key', () => {
    const mine: OdCell = {
      originZoneId: 'west',
      destinationZoneId: 'inside',
      vehicleClass: 'truck',
      vehiclesPerHour: 7,
    };
    const mineP: OdCell = { ...mine, vehicleClass: 'passenger', vehiclesPerHour: 5 };
    const cells = starterCells({
      places,
      cells: [mine, mineP],
      edited: new Set([odKey(mine), odKey(mineP)]),
      maxTrips: 1e9,
      hours: 3,
    });
    expect(cells).toContainEqual(mine);
    expect(cells).toContainEqual(mineP);
    expect(cells.filter((c) => odKey(c) === odKey(mineP))).toHaveLength(1);
  });
  it('stays under half of the cap by scaling down together', () => {
    const cells = starterCells({ places, cells: [], edited: new Set(), maxTrips: 1000, hours: 3 });
    expect(total(cells, 3)).toBeLessThan(1000 * STARTER_CAP_SHARE);
    expect(cells.length).toBeGreaterThan(0);
  });
  it('adds nothing when there are no places or the room is used up', () => {
    expect(
      starterCells({ places: [], cells: [], edited: new Set(), maxTrips: 1e6, hours: 3 }),
    ).toEqual([]);
    const big: OdCell = {
      originZoneId: 'a',
      destinationZoneId: 'b',
      vehicleClass: 'passenger',
      vehiclesPerHour: 1000,
    };
    const cells = starterCells({
      places,
      cells: [big],
      edited: new Set([odKey(big)]),
      maxTrips: 1000,
      hours: 3,
    });
    expect(cells).toEqual([big]);
  });
});
const placeArb: fc.Arbitrary<PlaceVM> = fc
  .tuple(
    fc.string({ minLength: 1, maxLength: 5 }),
    fc.constantFrom<PlaceVM['kind'][]>('INTERNAL', 'SURROUNDING'),
    fc.nat({ max: 9 }),
  )
  .map(([id, kind, g]) => place(id, kind, g));
// Feature: scenario-setup-ux, Property: starter values bounded and non-destructive
describe('Feature: scenario-setup-ux', () => {
  it('Property: starter values bounded and non-destructive (Validates: Requirements 6.6)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(placeArb, { selector: (p) => p.zoneId, maxLength: 8 }),
        fc.integer({ min: 1, max: 5_000_000 }),
        fc.integer({ min: 1, max: 12 }),
        fc.array(fc.tuple(fc.nat({ max: 7 }), fc.nat({ max: 7 }), fc.nat({ max: 2_000 })), {
          maxLength: 6,
        }),
        (ps, maxTrips, hours, rawEdited) => {
          const ids = ps.map((p) => p.zoneId);
          const edited: OdCell[] = rawEdited.flatMap(([o, d, v]) => {
            const from = ids[o % Math.max(ids.length, 1)];
            const to = ids[d % Math.max(ids.length, 1)];
            return from === undefined || to === undefined
              ? []
              : [
                  {
                    originZoneId: from,
                    destinationZoneId: to,
                    vehicleClass: 'passenger' as const,
                    vehiclesPerHour: v,
                  },
                ];
          });
          const unique = [...new Map(edited.map((c) => [odKey(c), c])).values()];
          const keys = new Set(unique.map(odKey));
          const out = starterCells({ places: ps, cells: unique, edited: keys, maxTrips, hours });
          // edited cells are untouched
          for (const c of unique) expect(out).toContainEqual(c);
          // the starter part alone is under half of the cap
          const starter = out.filter((c) => !keys.has(odKey(c)));
          expect(total(starter, hours)).toBeLessThan(Math.max(maxTrips * STARTER_CAP_SHARE, 1e-9));
          // one cell per OD key
          expect(new Set(out.map(odKey)).size).toBe(out.length);
          // determinism
          expect(
            starterCells({ places: ps, cells: unique, edited: keys, maxTrips, hours }),
          ).toEqual(out);
        },
      ),
    );
  });
});
