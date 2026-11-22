// The counts and first problems of the Places summary (scenario-setup-ux R4, modal lists). Pure: no
// React, no DOM, no network (ED-7). Works on the zone draft, which is what the user sees and edits.
import type { ZoneDraft } from './zone-draft';

export interface PlaceSummary {
  readonly count: number;
  readonly inside: number;
  readonly outside: number;
}
export type PlaceProblem =
  | { readonly kind: 'noName'; readonly zoneId: string }
  | { readonly kind: 'noRoads'; readonly zoneId: string; readonly name: string };

export function summarizePlaces(draft: ZoneDraft): PlaceSummary {
  const outside = draft.zones.filter((z) => z.kind === 'SURROUNDING').length;
  return { count: draft.zones.length, inside: draft.zones.length - outside, outside };
}

/** Places that block saving or cannot be used yet, in draft order. */
export function placeProblems(draft: ZoneDraft): PlaceProblem[] {
  return draft.zones.flatMap((z): PlaceProblem[] => {
    if (z.name.trim() === '') return [{ kind: 'noName', zoneId: z.zoneId }];
    if (z.kind === 'SURROUNDING' && z.gatewayEdgeIds.length === 0) {
      return [{ kind: 'noRoads', zoneId: z.zoneId, name: z.name }];
    }
    return [];
  });
}
