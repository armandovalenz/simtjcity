import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { OdCell } from '@simtj/contracts';
import type { OdRow } from '../../demand/logic/demand-draft';
import { odKey, type PlaceVM } from '../model/types';
import { nearCap, simpleEdit, simpleRows, totalTrips, type SimpleEdit } from './simple-view';
const places: PlaceVM[] = ['a', 'b', 'c'].map((id) => ({
  zoneId: id,
  name: `Place ${id}`,
  kind: id === 'a' ? 'INTERNAL' : 'SURROUNDING',
  gateways: [],
}));
const row = (key: string, c: Partial<OdCell> = {}): OdRow => ({
  rowKey: key,
  cell: {
    originZoneId: 'a',
    destinationZoneId: 'b',
    vehicleClass: 'passenger',
    vehiclesPerHour: 10,
    ...c,
  },
});
describe('simple trips view (R6.3, R6.12)', () => {
  it('lists one row per other place, with zero for a pair without a cell', () => {
    expect(simpleRows([], 'a', places)).toEqual([
      { kind: 'volume', destinationZoneId: 'b', name: 'Place b', vehiclesPerHour: 0 },
      { kind: 'volume', destinationZoneId: 'c', name: 'Place c', vehiclesPerHour: 0 },
    ]);
  });
  it('edits the existing passenger row instead of adding a second one', () => {
    expect(simpleEdit([row('r1')], 'a', 'b', 90)).toEqual({
      kind: 'edit',
      rowKey: 'r1',
      vehiclesPerHour: 90,
    });
    expect(simpleEdit([row('r1')], 'a', 'b', 10)).toEqual({ kind: 'none' });
  });
  it('adds one passenger cell for a pair without one, and nothing for zero', () => {
    expect(simpleEdit([], 'a', 'c', 40)).toEqual({
      kind: 'add',
      cell: {
        originZoneId: 'a',
        destinationZoneId: 'c',
        vehicleClass: 'passenger',
        vehiclesPerHour: 40,
      },
    });
    expect(simpleEdit([], 'a', 'c', 0)).toEqual({ kind: 'none' });
  });
  it('shows "edited in Advanced" for a pair with another vehicle type and leaves it alone', () => {
    const rows = [row('r1', { vehicleClass: 'truck', vehiclesPerHour: 5 })];
    expect(simpleRows(rows, 'a', places)[0]).toMatchObject({ kind: 'editedInAdvanced' });
  });
  it('never produces a bus cell (buses come only from transit lines)', () => {
    const edit = simpleEdit([], 'a', 'b', 1);
    expect(edit.kind === 'add' && (edit.cell.vehicleClass as string) === 'bus').toBe(false);
  });
  it('totals trips over the window and flags more than 80 percent of the cap', () => {
    expect(totalTrips([row('r1', { vehiclesPerHour: 100 })], 3)).toBe(300);
    expect(nearCap(300, 1000)).toBe(false);
    expect(nearCap(801, 1000)).toBe(true);
  });
});
/** The reducer's rule for the two events a Simple edit becomes, over rows (model of `reduce`). */
function applyEdit(rows: readonly OdRow[], e: SimpleEdit, key: string): OdRow[] {
  if (e.kind === 'none') return [...rows];
  if (e.kind === 'add') return [...rows, { rowKey: key, cell: e.cell }];
  return rows.map((r) =>
    r.rowKey === e.rowKey ? { ...r, cell: { ...r.cell, vehiclesPerHour: e.vehiclesPerHour } } : r,
  );
}
// Feature: scenario-setup-ux, Property: simple edits keep one cell per OD key
describe('Feature: scenario-setup-ux (simple edits)', () => {
  it('Property: simple edits keep one cell per OD key and never touch another class (Validates: Requirements 6.2)', () => {
    const edit = fc.tuple(
      fc.constantFrom('a', 'b', 'c'),
      fc.constantFrom('a', 'b', 'c'),
      fc.nat({ max: 9_999 }),
    );
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 30 }), (edits) => {
        const truck = row('truck', { vehicleClass: 'truck', vehiclesPerHour: 7 });
        let rows: OdRow[] = [truck];
        edits.forEach(([from, to, vph], i) => {
          if (from === to) return;
          rows = applyEdit(rows, simpleEdit(rows, from, to, vph), `k${String(i)}`);
        });
        expect(new Set(rows.map((r) => odKey(r.cell))).size).toBe(rows.length);
        expect(rows.find((r) => r.rowKey === 'truck')).toEqual(truck);
      }),
    );
  });
});
