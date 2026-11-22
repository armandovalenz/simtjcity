// The numbers and words of the entrances and exits summary and its dialog (scenario-setup-ux, modal
// lists). Pure: no React, no DOM, no network (ED-7). The counts come straight from the places and
// the Traffic_Input flags the session already holds; nothing here is a second copy of that state.
import type { OdCell } from '@simtj/contracts';
import type { PlaceVM } from '../model/types';
import { surroundingNeeds } from '../progress/derive-setup-progress';
import { countChoices, surroundingInputs, choiceOf } from './choice';

export interface EntrancesProblem {
  readonly zoneId: string;
  readonly name: string;
  /** Trips start at the place but no road is marked for cars to enter. */
  readonly noEntrance: boolean;
  /** Trips end at the place but no road is marked for cars to leave. */
  readonly noExit: boolean;
}
export interface EntrancesSummary {
  /** Places outside the area (the ones that have entrance and exit roads). */
  readonly places: number;
  /** Linked roads over all those places. */
  readonly total: number;
  /** Roads whose choice is not "Not used". */
  readonly marked: number;
  /** Roads where cars enter ("Enter" or "Both"). */
  readonly enters: number;
  /** Roads where cars leave ("Leave" or "Both"). */
  readonly leaves: number;
  /** Places missing a direction their trips use, in place order. */
  readonly problems: readonly EntrancesProblem[];
}

export function summarizeEntrances(
  places: readonly PlaceVM[],
  cells: readonly OdCell[],
): EntrancesSummary {
  const outside = places.filter((p) => p.kind === 'SURROUNDING');
  let total = 0;
  let marked = 0;
  let enters = 0;
  let leaves = 0;
  for (const place of outside) {
    total += place.gateways.length;
    marked += place.gateways.filter((g) => choiceOf(g.direction) !== 'none').length;
    const counts = countChoices(place);
    enters += counts.enters;
    leaves += counts.leaves;
  }
  const problems = surroundingInputs(places, cells).flatMap((s) => {
    const need = surroundingNeeds(s);
    return need.entrance || need.exit
      ? [{ zoneId: s.zoneId, name: s.name, noEntrance: need.entrance, noExit: need.exit }]
      : [];
  });
  return { places: outside.length, total, marked, enters, leaves, problems };
}

/**
 * The places the dialog shows for a filter: a place stays when its name matches or any of its
 * roads' names match (roads are then narrowed to the matching ones unless the place itself
 * matches), and "only problems" keeps the places in `problemZoneIds`. Case and accents ignored.
 */
export function filterPlaces(
  places: readonly PlaceVM[],
  query: string,
  onlyProblems: boolean,
  problemZoneIds: ReadonlySet<string>,
  roadName: (edgeId: string) => string,
): PlaceVM[] {
  const fold = (s: string): string =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const q = fold(query.trim());
  return places.flatMap((place) => {
    if (onlyProblems && !problemZoneIds.has(place.zoneId)) return [];
    if (q === '' || fold(place.name).includes(q)) return [place];
    const gateways = place.gateways.filter((g) => fold(roadName(g.edgeId)).includes(q));
    return gateways.length === 0 ? [] : [{ ...place, gateways }];
  });
}
