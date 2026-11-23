// "Start from typical weekday morning" over main's draft (scenario-setup-ux R6.5, R6.6). Pure.
// Starter_Values are example assumptions, never measured. The label is derived from the draft: a
// row counts as an example when it still equals the starter value of its place pair, so editing it
// removes the label, and nothing is stored that could outlive the edit.
import { MAX_TRIP_COUNT, type OdCell, type TimeProfile } from '@simtj/contracts';
import type { OdRow } from '../../demand/logic/demand-draft';
import { odKey, type PlaceVM } from '../model/types';
import { starterCells } from '../starter-values';
/** Hours in the time window, as a whole number (at least 1) so volumes and trips line up. */
export function windowHours(profile: TimeProfile): number {
  const seconds = profile.timeWindow.endSeconds - profile.timeWindow.startSeconds;
  return Math.max(1, Math.round(seconds / 3600));
}
/** The full starter set for these places, ignoring what the user has entered. */
export function starterSet(places: readonly PlaceVM[], profile: TimeProfile): OdCell[] {
  return starterCells({
    places,
    cells: [],
    edited: new Set(),
    maxTrips: MAX_TRIP_COUNT,
    hours: windowHours(profile),
  });
}
/** Cells to add: starter cells for pairs the draft has no row for. Existing rows are never touched. */
export function starterAdditions(
  places: readonly PlaceVM[],
  rows: readonly OdRow[],
  profile: TimeProfile,
): OdCell[] {
  const have = new Set(rows.map((r) => odKey(r.cell)));
  const out = starterCells({
    places,
    cells: rows.map((r) => r.cell),
    edited: have,
    maxTrips: MAX_TRIP_COUNT,
    hours: windowHours(profile),
  });
  return out.filter((c) => !have.has(odKey(c)));
}
/** Row keys whose cell still equals the starter value of its pair. */
export function exampleRowKeys(
  places: readonly PlaceVM[],
  rows: readonly OdRow[],
  profile: TimeProfile,
): ReadonlySet<string> {
  const set = new Map(starterSet(places, profile).map((c) => [odKey(c), c.vehiclesPerHour]));
  return new Set(
    rows.filter((r) => set.get(odKey(r.cell)) === r.cell.vehiclesPerHour).map((r) => r.rowKey),
  );
}
