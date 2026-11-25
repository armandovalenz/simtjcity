// Road segment name fallback (scenario-setup-ux R2.4). A segment shows its street name; without one,
// "Unnamed road near {street}" when a named street lies within 100 m, else "Unnamed road segment".
// The raw edge ID never serves as the name; it lives in Technical_Details. Pure.
import { pointToSegmentDistanceMeters, type LonLat } from '@simtj/geospatial';
import type { LocalMessageKey } from '../i18n/editor-messages';
export const NEAR_STREET_METERS = 100;
export interface NamedStreet {
  readonly name: string;
  /** Polyline vertices `[longitude, latitude]`. */
  readonly coordinates: readonly LonLat[];
}
export type RoadName =
  | { readonly kind: 'named'; readonly name: string }
  | { readonly kind: 'near'; readonly street: string }
  | { readonly kind: 'unnamed' };
function distanceToStreet(point: LonLat, street: NamedStreet): number {
  const c = street.coordinates;
  if (c.length === 1) return pointToSegmentDistanceMeters(point, c[0] as LonLat, c[0] as LonLat);
  let best = Infinity;
  for (let i = 0; i + 1 < c.length; i += 1) {
    const d = pointToSegmentDistanceMeters(point, c[i] as LonLat, c[i + 1] as LonLat);
    if (d < best) best = d;
  }
  return best;
}
/**
 * `name` is the segment's own street name. `point` is a position on the segment (its midpoint).
 * Ties between streets at the same distance go to the name that sorts first, so the result does not
 * depend on the order of `streets`.
 */
export function roadName(
  name: string | undefined,
  point: LonLat,
  streets: readonly NamedStreet[],
): RoadName {
  if (name !== undefined && name.trim() !== '') return { kind: 'named', name };
  let bestName: string | null = null;
  let bestDistance = Infinity;
  for (const street of streets) {
    const d = distanceToStreet(point, street);
    if (d > NEAR_STREET_METERS) continue;
    if (d < bestDistance || (d === bestDistance && bestName !== null && street.name < bestName)) {
      bestDistance = d;
      bestName = street.name;
    }
  }
  return bestName === null ? { kind: 'unnamed' } : { kind: 'near', street: bestName };
}
export function roadNameKey(
  r: RoadName,
): { key: LocalMessageKey; params: Record<string, string> } | { name: string } {
  switch (r.kind) {
    case 'named':
      return { name: r.name };
    case 'near':
      return { key: 'editor.road.near', params: { street: r.street } };
    case 'unnamed':
      return { key: 'editor.road.unnamed', params: {} };
  }
}
