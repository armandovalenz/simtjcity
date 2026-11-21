// Simple trips view (scenario-setup-ux R6.2 to R6.4, R6.12). Both views edit the same `DemandDraft`;
// there is no second model. The Simple view reads and writes the `passenger` OD_Cell of one pair.
// A pair the Simple view cannot show faithfully (several vehicle classes, or a cell that is not a
// plain passenger flow) is reported as `editedInAdvanced` and left alone. Pure.
import type { OdCell } from '@simtj/contracts';
import { odKey, type DemandDraft, type PlaceVM } from '../model/types';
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
  draft: DemandDraft,
  fromZoneId: string,
  places: readonly PlaceVM[],
): SimpleRow[] {
  const rows: SimpleRow[] = [];
  for (const p of places) {
    if (p.zoneId === fromZoneId) continue;
    const pair = draft.odMatrix.filter(
      (c) => c.originZoneId === fromZoneId && c.destinationZoneId === p.zoneId,
    );
    const others = pair.filter((c) => c.vehicleClass !== 'passenger' && c.vehiclesPerHour > 0);
    if (others.length > 0) {
      rows.push({ kind: 'editedInAdvanced', destinationZoneId: p.zoneId, name: p.name });
      continue;
    }
    const passenger = pair.find((c) => c.vehicleClass === 'passenger');
    rows.push({
      kind: 'volume',
      destinationZoneId: p.zoneId,
      name: p.name,
      vehiclesPerHour: passenger?.vehiclesPerHour ?? 0,
    });
  }
  return rows;
}
/** Writes one cell, exactly as the Advanced table would (one cell per OD_Key). */
export function setCellVolume(
  draft: DemandDraft,
  fromZoneId: string,
  toZoneId: string,
  vehicleClass: OdCell['vehicleClass'],
  vehiclesPerHour: number,
): DemandDraft {
  const cell: OdCell = {
    originZoneId: fromZoneId,
    destinationZoneId: toZoneId,
    vehicleClass,
    vehiclesPerHour,
  };
  const key = odKey(cell);
  const at = draft.odMatrix.findIndex((c) => odKey(c) === key);
  const odMatrix =
    at === -1 ? [...draft.odMatrix, cell] : draft.odMatrix.map((c, i) => (i === at ? cell : c));
  return { ...draft, odMatrix };
}
/** Writes the passenger cell of one pair. */
export function setSimpleVolume(
  draft: DemandDraft,
  fromZoneId: string,
  toZoneId: string,
  vehiclesPerHour: number,
): DemandDraft {
  return setCellVolume(draft, fromZoneId, toZoneId, 'passenger', vehiclesPerHour);
}
export function removeCell(draft: DemandDraft, key: string): DemandDraft {
  return { ...draft, odMatrix: draft.odMatrix.filter((c) => odKey(c) !== key) };
}
export type TripsView = 'simple' | 'advanced';
export interface TripsViewState {
  readonly view: TripsView;
  readonly draft: DemandDraft;
}
export type TripsViewEvent =
  | { readonly type: 'switch'; readonly to: TripsView }
  | {
      readonly type: 'setSimple';
      readonly from: string;
      readonly to: string;
      readonly vph: number;
    };
/** Switching views never rewrites the draft (R6.2). */
export function reduceTripsView(state: TripsViewState, event: TripsViewEvent): TripsViewState {
  if (event.type === 'switch') return { ...state, view: event.to };
  return { ...state, draft: setSimpleVolume(state.draft, event.from, event.to, event.vph) };
}
/** Running total over the window (R6.8): vehicles per hour times hours, summed. */
export function totalTrips(draft: DemandDraft, hours: number): number {
  return Math.round(draft.odMatrix.reduce((n, c) => n + c.vehiclesPerHour * hours, 0));
}
/** True when the total is above 80 percent of the cap, so the hint switches to "{n} of {cap}". */
export function nearCap(total: number, maxTrips: number): boolean {
  return maxTrips > 0 && total > maxTrips * 0.8;
}
