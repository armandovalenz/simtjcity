// Simple trips view (scenario-setup-ux R6.2 to R6.4, R6.12). Both views edit the same session
// `DemandDraft`; there is no second model. The Simple view reads and writes the `passenger` OD_Cell
// of one pair through main's demand events. A pair the Simple view cannot show faithfully (another
// vehicle type with a volume) is reported as `editedInAdvanced` and left alone. Pure.
import type { OdCell } from '@simtj/contracts';
import type { OdRow } from '../../demand/logic/demand-draft';
import type { PlaceVM } from '../model/types';
export type SimpleRow =
  | {
      readonly kind: 'volume';
      readonly destinationZoneId: string;
      readonly name: string;
      readonly vehiclesPerHour: number;
    }
  | {
      readonly kind: 'editedInAdvanced';
      readonly destinationZoneId: string;
      readonly name: string;
    };
/** Rows for "Trips from {place}": one per other place. */
export function simpleRows(
  rows: readonly OdRow[],
  fromZoneId: string,
  places: readonly PlaceVM[],
): SimpleRow[] {
  const out: SimpleRow[] = [];
  for (const p of places) {
    if (p.zoneId === fromZoneId) continue;
    const pair = rows.filter(
      (r) => r.cell.originZoneId === fromZoneId && r.cell.destinationZoneId === p.zoneId,
    );
    const others = pair.filter(
      (r) => r.cell.vehicleClass !== 'passenger' && r.cell.vehiclesPerHour > 0,
    );
    if (others.length > 0) {
      out.push({ kind: 'editedInAdvanced', destinationZoneId: p.zoneId, name: p.name });
      continue;
    }
    const passenger = pair.find((r) => r.cell.vehicleClass === 'passenger');
    out.push({
      kind: 'volume',
      destinationZoneId: p.zoneId,
      name: p.name,
      vehiclesPerHour: passenger?.cell.vehiclesPerHour ?? 0,
    });
  }
  return out;
}
/** What one Simple field commit means for the draft: a main event, or nothing. */
export type SimpleEdit =
  | { readonly kind: 'edit'; readonly rowKey: string; readonly vehiclesPerHour: number }
  | { readonly kind: 'add'; readonly cell: OdCell }
  | { readonly kind: 'none' };
export function simpleEdit(
  rows: readonly OdRow[],
  fromZoneId: string,
  toZoneId: string,
  vehiclesPerHour: number,
): SimpleEdit {
  const row = rows.find(
    (r) =>
      r.cell.originZoneId === fromZoneId &&
      r.cell.destinationZoneId === toZoneId &&
      r.cell.vehicleClass === 'passenger',
  );
  if (row !== undefined) {
    return row.cell.vehiclesPerHour === vehiclesPerHour
      ? { kind: 'none' }
      : { kind: 'edit', rowKey: row.rowKey, vehiclesPerHour };
  }
  // No cell yet: a zero would add a row that says nothing.
  if (vehiclesPerHour === 0) return { kind: 'none' };
  return {
    kind: 'add',
    cell: {
      originZoneId: fromZoneId,
      destinationZoneId: toZoneId,
      vehicleClass: 'passenger',
      vehiclesPerHour,
    },
  };
}
/** Running total over the window (R6.8): vehicles per hour times hours, summed. */
export function totalTrips(rows: readonly OdRow[], hours: number): number {
  return Math.round(rows.reduce((n, r) => n + r.cell.vehiclesPerHour * hours, 0));
}
/** True when the total is above 80 percent of the cap, so the hint switches to "{n} of {cap}". */
export function nearCap(total: number, maxTrips: number): boolean {
  return maxTrips > 0 && total > maxTrips * 0.8;
}
