// "Use the whole Zona Río area" (scenario-setup-ux R13.7 to R13.9). Pure.
// The full fixed rectangle when its geodesic area is within the cap. Otherwise the largest box
// of at most the cap centered on the rectangle, with the rectangle's own aspect ratio (both sides
// scaled by the same factor, found by bisection on the geodesic area the server uses).
import { boxAreaKm2, roundCoord, type BoxBounds, type BoxDraft } from './box-draft';
export type WholeAreaNote = 'wholeArea' | 'wholeAreaTooLarge';
export interface WholeAreaResult {
  readonly box: BoxDraft;
  readonly note: WholeAreaNote;
}
const ITERATIONS = 40;
function scaled(f: BoxDraft, s: number): BoxDraft {
  const lon = (f.west + f.east) / 2;
  const lat = (f.south + f.north) / 2;
  const hw = ((f.east - f.west) / 2) * s;
  const hh = ((f.north - f.south) / 2) * s;
  return {
    west: Math.max(roundCoord(lon - hw), f.west),
    east: Math.min(roundCoord(lon + hw), f.east),
    south: Math.max(roundCoord(lat - hh), f.south),
    north: Math.min(roundCoord(lat + hh), f.north),
  };
}
export function wholeAreaBox(bounds: BoxBounds): WholeAreaResult {
  const f = bounds.fixture;
  if (boxAreaKm2(f) <= bounds.maxKm2) return { box: f, note: 'wholeArea' };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < ITERATIONS; i += 1) {
    const mid = (lo + hi) / 2;
    if (boxAreaKm2(scaled(f, mid)) <= bounds.maxKm2) lo = mid;
    else hi = mid;
  }
  return { box: scaled(f, lo), note: 'wholeAreaTooLarge' };
}
