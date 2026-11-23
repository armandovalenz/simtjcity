// Starter_Values for "Start from typical weekday morning" (scenario-setup-ux R6.5, R6.6, design
// "Starter values"). A pure, deterministic function of the places. These are EXAMPLE ASSUMPTIONS,
// never measured: the UI labels them "Example assumptions, synthetic. Change them to fit your case."
//
// Rules (also the contract of the tests):
//  1. Pairs: every Surrounding place to every Internal place and back, plus through traffic in both
//     directions between the two Surrounding places with the most gateways (ties: smaller zoneId).
//  2. Volume: BASE_VEHICLES_PER_HOUR per pair, scaled by the Surrounding place's gateway count
//     (1 to MAX_GATEWAY_SCALE). Through traffic uses the smaller of the two gateway counts.
//  3. Vehicle type: passenger only. Every other class starts at zero (no cell).
//  4. Cap: the total of starter trips plus the trips of cells the user already edited stays below
//     50 percent of `maxTrips`. When it would not, every starter volume is scaled down together,
//     rounding down. A cell that rounds to zero is dropped.
//  5. Only cells the user has NOT edited are touched. Edited cells are returned unchanged.
// BASE_VEHICLES_PER_HOUR is a placeholder pending a product decision (design, risk 2).
import type { OdCell } from '@simtj/contracts';
import { odKey, type PlaceVM } from './model/types';
export const BASE_VEHICLES_PER_HOUR = 60;
export const MAX_GATEWAY_SCALE = 4;
export const STARTER_CAP_SHARE = 0.5;
/** Contract cap for one cell (`MAX_VEHICLES_PER_HOUR_PER_CELL`, 10,000); passed in, not imported. */
export const DEFAULT_MAX_CELL_VPH = 10_000;
export interface StarterInput {
  readonly places: readonly PlaceVM[];
  /** The draft's current cells. */
  readonly cells: readonly OdCell[];
  /** `odKey`s of cells the user typed. They are never overwritten. */
  readonly edited: ReadonlySet<string>;
  /** `maxDemandTrips`. Not a contract constant yet: the caller passes the value it uses. */
  readonly maxTrips: number;
  /** Length of the time window in hours. */
  readonly hours: number;
  readonly maxCellVph?: number;
}
const byId = (a: PlaceVM, b: PlaceVM): number =>
  a.zoneId < b.zoneId ? -1 : a.zoneId > b.zoneId ? 1 : 0;
function pairs(places: readonly PlaceVM[]): { from: string; to: string; weight: number }[] {
  const internal = places.filter((p) => p.kind === 'INTERNAL').sort(byId);
  const outside = places.filter((p) => p.kind === 'SURROUNDING').sort(byId);
  const scale = (p: PlaceVM): number => Math.min(Math.max(p.gateways.length, 1), MAX_GATEWAY_SCALE);
  const out: { from: string; to: string; weight: number }[] = [];
  for (const o of outside) {
    for (const i of internal) {
      out.push({ from: o.zoneId, to: i.zoneId, weight: scale(o) });
      out.push({ from: i.zoneId, to: o.zoneId, weight: scale(o) });
    }
  }
  const busiest = [...outside]
    .sort((a, b) => b.gateways.length - a.gateways.length || byId(a, b))
    .slice(0, 2);
  const [a, b] = busiest;
  if (a !== undefined && b !== undefined) {
    const weight = Math.min(scale(a), scale(b));
    out.push({ from: a.zoneId, to: b.zoneId, weight }, { from: b.zoneId, to: a.zoneId, weight });
  }
  return out;
}
export function starterCells(input: StarterInput): OdCell[] {
  const maxCell = input.maxCellVph ?? DEFAULT_MAX_CELL_VPH;
  const kept = input.cells.filter((c) => input.edited.has(odKey(c)));
  const keptTrips = kept.reduce((n, c) => n + c.vehiclesPerHour * input.hours, 0);
  const wanted = pairs(input.places)
    .map((p) => ({
      originZoneId: p.from,
      destinationZoneId: p.to,
      vehicleClass: 'passenger' as const,
      vehiclesPerHour: Math.min(maxCell, BASE_VEHICLES_PER_HOUR * p.weight),
    }))
    .filter((c) => !input.edited.has(odKey(c)));
  const wantedTrips = wanted.reduce((n, c) => n + c.vehiclesPerHour * input.hours, 0);
  const room = Math.max(0, input.maxTrips * STARTER_CAP_SHARE - keptTrips);
  // Strictly below the share: scale to just under it, never up.
  const factor = wantedTrips === 0 ? 0 : Math.min(1, (room * 0.999999) / wantedTrips);
  const scaled =
    factor >= 1 && wantedTrips < room
      ? wanted
      : wanted
          .map((c) => ({ ...c, vehiclesPerHour: Math.floor(c.vehiclesPerHour * factor) }))
          .filter((c) => c.vehiclesPerHour > 0);
  return [...kept, ...scaled].sort((x, y) =>
    odKey(x) < odKey(y) ? -1 : odKey(x) > odKey(y) ? 1 : 0,
  );
}
