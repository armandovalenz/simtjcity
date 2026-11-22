// G-04: the edges a Surrounding_Zone may name as Gateway_Edges (Requirement 26.13). The editor lists
// these instead of reimplementing the distance the Zone_Validator uses.
import type { AxisAlignedBox } from '@simtj/contracts';
import { boxExtent } from '../box.js';
import type { FeatureIndex, FeatureIndexEdge } from '../feature-index.js';
import { distanceToBoxRingMeters } from './zone-validator.js';

/**
 * Edges whose polyline lies within `toleranceMeters` of the study-area box ring, sorted by `edgeId`.
 * Uses the same distance (local frame at the box centre latitude, four box sides) as the
 * Zone_Validator's `GATEWAY_EDGE_NOT_ON_BOUNDARY` check, so an edge listed here passes that check
 * and an edge not listed fails it. A non-finite or negative tolerance yields no candidates.
 */
export function gatewayCandidateEdges(
  featureIndex: Pick<FeatureIndex, 'edges'>,
  box: AxisAlignedBox,
  toleranceMeters: number,
): FeatureIndexEdge[] {
  if (!Number.isFinite(toleranceMeters) || toleranceMeters < 0) return [];
  const extent = boxExtent(box);
  return featureIndex.edges
    .filter((edge) => distanceToBoxRingMeters(edge, extent) <= toleranceMeters)
    .sort((a, b) => (a.edgeId < b.edgeId ? -1 : a.edgeId > b.edgeId ? 1 : 0));
}
