// Road_Guard reference geometry (Requirement 16.1): the roads artifact of the network revision, never
// the licensed basemap tiles. The artifact carries `laneCount`, `allowsVehicles` and `allowsBus`
// per edge and a Point per junction; it has no lane width and no junction polygon, so the guard
// uses its documented defaults for both (see `@simtj/playback` `road-guard.ts`).
import {
  createRoadIndex,
  type RoadGuardEdge,
  type RoadGuardJunction,
  type RoadIndex,
} from '@simtj/playback';
import type { RoadsIndex } from './roads';

/** An edge is not drivable only when the artifact says vehicles AND buses are not allowed. */
export const isDrivable = (f: { allowsVehicles?: boolean; allowsBus?: boolean }): boolean =>
  !(f.allowsVehicles === false && f.allowsBus !== true);

export function toRoadGuardInput(roads: RoadsIndex): {
  edges: RoadGuardEdge[];
  junctions: RoadGuardJunction[];
} {
  const edges: RoadGuardEdge[] = [];
  const junctions: RoadGuardJunction[] = [];
  for (const f of roads.features) {
    if (f.kind === 'edge' && f.geometry.type === 'LineString') {
      edges.push({
        id: f.id,
        coordinates: f.geometry.coordinates,
        drivable: isDrivable(f),
        ...(f.laneCount === undefined ? {} : { laneCount: f.laneCount }),
        ...(f.fromJunctionId === undefined ? {} : { fromJunctionId: f.fromJunctionId }),
        ...(f.toJunctionId === undefined ? {} : { toJunctionId: f.toJunctionId }),
      });
    } else if (f.kind === 'junction' && f.geometry.type === 'Point') {
      junctions.push({ id: f.id, coordinates: f.geometry.coordinates });
    }
  }
  return { edges, junctions };
}

export type RoadGuardBuild = { ok: true; index: RoadIndex } | { ok: false };

/** Builds the index once per roads document; a failure (size bound) is reported, never swallowed. */
export function buildRoadGuardIndex(roads: RoadsIndex): RoadGuardBuild {
  try {
    return { ok: true, index: createRoadIndex(toRoadGuardInput(roads)) };
  } catch {
    return { ok: false };
  }
}
