import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, odKey, type DemandDraft, type PlaceVM } from '../model/types';
import {
  nearCap,
  reduceTripsView,
  setSimpleVolume,
  simpleRows,
  totalTrips,
  type TripsViewEvent,
  type TripsViewState,
} from './simple-view';
const places: PlaceVM[] = ['a', 'b', 'c'].map((id) => ({
  zoneId: id,
  name: `Place ${id}`,
  kind: id === 'a' ? 'INTERNAL' : 'SURROUNDING',
  gateways: [],
}));
describe('simple trips view (R6.3, R6.12)', () => {
  it('lists one row per other place, with zero for a pair without a cell', () => {
    expect(simpleRows(EMPTY_DRAFT, 'a', places)).toEqual([
      { kind: 'volume', destinationZoneId: 'b', name: 'Place b', vehiclesPerHour: 0 },
      { kind: 'volume', destinationZoneId: 'c', name: 'Place c', vehiclesPerHour: 0 },
    ]);
  });
  it('writes one passenger cell per pair, replacing instead of duplicating', () => {
    const one = setSimpleVolume(EMPTY_DRAFT, 'a', 'b', 40);
    const two = setSimpleVolume(one, 'a', 'b', 90);
    expect(two.odMatrix).toEqual([
      { originZoneId: 'a', destinationZoneId: 'b', vehicleClass: 'passenger', vehiclesPerHour: 90 },
    ]);
  });
  it('shows "edited in Advanced" for a pair with another vehicle class and leaves it alone', () => {
    const draft: DemandDraft = {
      ...EMPTY_DRAFT,
      odMatrix: [
        { originZoneId: 'a', destinationZoneId: 'b', vehicleClass: 'truck', vehiclesPerHour: 5 },
      ],
    };
    expect(simpleRows(draft, 'a', places)[0]).toMatchObject({ kind: 'editedInAdvanced' });
  });
  it('never writes a bus cell (buses are not a vehicle class of OD demand)', () => {
    const draft = setSimpleVolume(EMPTY_DRAFT, 'a', 'b', 1);
    expect(draft.odMatrix.every((c) => (c.vehicleClass as string) !== 'bus')).toBe(true);
  });
  it('totals trips over the window and flags more than 80 percent of the cap', () => {
    const draft = setSimpleVolume(EMPTY_DRAFT, 'a', 'b', 100);
    expect(totalTrips(draft, 3)).toBe(300);
    expect(nearCap(300, 1000)).toBe(false);
    expect(nearCap(801, 1000)).toBe(true);
  });
});
const edit = fc.record({
  type: fc.constant('setSimple' as const),
  from: fc.constantFrom('a', 'b', 'c'),
  to: fc.constantFrom('a', 'b', 'c'),
  vph: fc.nat({ max: 9_999 }),
});
const sw = fc.record({
  type: fc.constant('switch' as const),
  to: fc.constantFrom<('simple' | 'advanced')[]>('simple', 'advanced'),
});
// Feature: scenario-setup-ux, Property: view switch round trip
describe('Feature: scenario-setup-ux (view switch)', () => {
  it('Property: view switch round trip (Validates: Requirements 6.2)', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(edit, sw), { maxLength: 30 }), (events: TripsViewEvent[]) => {
        const start: TripsViewState = { view: 'simple', draft: EMPTY_DRAFT };
        const withSwitches = events.reduce(reduceTripsView, start);
        const editsOnly = events
          .filter((e) => e.type === 'setSimple')
          .reduce(reduceTripsView, start);
        // Switching never changes the draft: it is the one the edits alone made.
        expect(withSwitches.draft).toEqual(editsOnly.draft);
        // Simple, then Advanced, then Simple leaves the draft equal.
        const roundTrip = reduceTripsView(
          reduceTripsView(withSwitches, { type: 'switch', to: 'advanced' }),
          { type: 'switch', to: 'simple' },
        );
        expect(roundTrip.draft).toEqual(withSwitches.draft);
        expect(new Set(roundTrip.draft.odMatrix.map(odKey)).size).toBe(
          roundTrip.draft.odMatrix.length,
        );
      }),
    );
  });
});
