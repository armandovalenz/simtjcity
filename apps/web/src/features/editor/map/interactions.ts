// Map click handling (Requirements 8.1 to 8.3). A click is looked up in the Feature_Index with a
// 15 m tolerance; a miss clears the selection, a match from another network revision is rejected,
// and an edge match is normalized to its canonical edge by the reducer (ED-1).
import { lookupFeature, type FeatureIndex } from '@simtj/geospatial';
import type { EditorEvent } from '../session/events';

export const CLICK_TOLERANCE_METERS = 15;

export function clickToEvent(
  featureIndex: FeatureIndex,
  expectedNetworkRevisionId: string,
  lngLat: { readonly lng: number; readonly lat: number },
): EditorEvent | null {
  const found = lookupFeature(featureIndex, [lngLat.lng, lngLat.lat], CLICK_TOLERANCE_METERS);
  if (!found.ok) return null;
  const match = found.match;
  if (match === null) return { type: 'selectionCleared', announce: 'noFeature' };
  if (match.networkRevisionId !== expectedNetworkRevisionId) {
    return { type: 'networkMismatchOnClick' };
  }
  return match.kind === 'edge'
    ? { type: 'select', selection: { kind: 'edge', id: match.edgeId } }
    : { type: 'select', selection: { kind: 'junction', id: match.junctionId } };
}
