// Pure part of the editor's Helper delegation port (spin-agent-delegation, 4.3): which of the places
// a recommendation names can be drawn on the open map. Unknown ids are dropped, never guessed, and
// a place from another network revision than the map's is skipped. View-only: nothing here reaches
// the patch set.
import { MAX_HELPER_ID_LIST, type RecommendationTarget } from '@simtj/contracts';

export interface MapPlace {
  readonly kind: 'edge' | 'junction';
  readonly id: string;
}

/**
 * The map features for `places`. A road segment is an edge, an intersection is a junction, and a
 * traffic signal sits at its junction (the signal id is the junction id of the network). Each
 * must exist in the open network revision. Unique, in request order, at most MAX_HELPER_ID_LIST.
 */
export function resolveMapPlaces(
  places: readonly RecommendationTarget[],
  open: {
    readonly networkRevisionId: string;
    readonly edges: ReadonlySet<string>;
    readonly junctions: ReadonlySet<string>;
  },
): MapPlace[] {
  const out: MapPlace[] = [];
  for (const place of places) {
    if (out.length >= MAX_HELPER_ID_LIST) break;
    if (place.networkRevisionId !== open.networkRevisionId) continue;
    const kind = place.kind === 'ROAD_SEGMENT' ? 'edge' : 'junction';
    const known = kind === 'edge' ? open.edges : open.junctions;
    if (!known.has(place.id)) continue;
    if (out.some((p) => p.kind === kind && p.id === place.id)) continue;
    out.push({ kind, id: place.id });
  }
  return out;
}
