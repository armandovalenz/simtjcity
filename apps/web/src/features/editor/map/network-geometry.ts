// The network as SUMO understands it (Requirement 26): a read model over the `NetworkGeometry`
// artifact and the pure builders of the lane, connection and junction-shape sources. WGS84
// `[longitude, latitude]` only. Lane, connection and junction IDs are SUMO IDs scoped to the
// network revision; `fid` carries them so `promoteId` and feature state work (1.4).
import type { NetworkGeometry } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import type { OverlayCollection, OverlayFeature, Position } from './sources';

export type NetworkLane = NetworkGeometry['lanes'][number];
export type NetworkConnection = NetworkGeometry['connections'][number];
export type NetworkJunction = NetworkGeometry['junctions'][number];

/** How a lane is drawn: `vehicle` and `bus` by default; `closed` and `nonVehicle` only on request. */
export type LaneClass = 'vehicle' | 'bus' | 'closed' | 'nonVehicle';

const MOTOR_CLASSES: ReadonlySet<string> = new Set([
  'private',
  'emergency',
  'authority',
  'army',
  'vip',
  'passenger',
  'hov',
  'taxi',
  'bus',
  'coach',
  'delivery',
  'truck',
  'trailer',
  'motorcycle',
  'moped',
  'evehicle',
  'container',
]);
/** Classes that do not make a lane a general-traffic lane. */
const PUBLIC_TRANSPORT_AND_SERVICE: ReadonlySet<string> = new Set([
  'bus',
  'coach',
  'emergency',
  'authority',
  'army',
  'vip',
]);

/** An empty `allow` is a closed lane; no motor class is a non-vehicle lane; bus and coach only is a bus lane. */
export function laneClassOf(allow: readonly string[]): LaneClass {
  if (allow.length === 0) return 'closed';
  if (!allow.some((c) => MOTOR_CLASSES.has(c))) return 'nonVehicle';
  const general = allow.some((c) => MOTOR_CLASSES.has(c) && !PUBLIC_TRANSPORT_AND_SERVICE.has(c));
  return !general && allow.some((c) => c === 'bus' || c === 'coach') ? 'bus' : 'vehicle';
}

export const mpsToKmh = (mps: number): number => Math.round(mps * 3.6 * 10) / 10;

/** Lookups over one `NetworkGeometry`, built once per load. Lanes of an edge are in index order. */
export interface GeometryIndex {
  readonly geometry: NetworkGeometry;
  readonly lanesByEdge: ReadonlyMap<string, readonly NetworkLane[]>;
  readonly laneById: ReadonlyMap<string, NetworkLane>;
  readonly junctionById: ReadonlyMap<string, NetworkJunction>;
  readonly connectionsByJunction: ReadonlyMap<string, readonly NetworkConnection[]>;
}

const cache = new WeakMap<NetworkGeometry, GeometryIndex>();

export function indexGeometry(geometry: NetworkGeometry): GeometryIndex {
  const hit = cache.get(geometry);
  if (hit !== undefined) return hit;
  const lanesByEdge = new Map<string, NetworkLane[]>();
  const laneById = new Map<string, NetworkLane>();
  for (const lane of geometry.lanes) {
    laneById.set(lane.laneId, lane);
    const list = lanesByEdge.get(lane.edgeId);
    if (list === undefined) lanesByEdge.set(lane.edgeId, [lane]);
    else list.push(lane);
  }
  for (const list of lanesByEdge.values()) list.sort((a, b) => a.index - b.index);
  const junctionById = new Map(geometry.junctions.map((j) => [j.junctionId, j] as const));
  const connectionsByJunction = new Map<string, NetworkConnection[]>();
  for (const connection of geometry.connections) {
    const list = connectionsByJunction.get(connection.junctionId);
    if (list === undefined) connectionsByJunction.set(connection.junctionId, [connection]);
    else list.push(connection);
  }
  const index: GeometryIndex = {
    geometry,
    lanesByEdge,
    laneById,
    junctionById,
    connectionsByJunction,
  };
  cache.set(geometry, index);
  return index;
}

/** The latitude the lane width expression is computed at: the middle of the document bbox. */
export function geometryLatitude(geometry: NetworkGeometry): number {
  const [, south, , north] = geometry.bboxWgs84;
  return (south + north) / 2;
}

const copy = (p: readonly number[]): Position => [p[0] as number, p[1] as number];
const FALLBACK_WIDTH_METERS = 3.2;

export function laneSourceData(
  geometry: NetworkGeometry,
  roads: RoadsFeatureCollection,
): OverlayCollection {
  const editable = new Map<string, boolean>();
  for (const f of roads.features) {
    if (f.properties.kind === 'edge') editable.set(f.id, f.properties.inStudyArea);
  }
  const features: OverlayFeature[] = geometry.lanes.map((lane) => ({
    type: 'Feature',
    id: lane.laneId,
    geometry: { type: 'LineString', coordinates: lane.shape.coordinates.map(copy) },
    properties: {
      fid: lane.laneId,
      kind: 'lane',
      edgeId: lane.edgeId,
      index: lane.index,
      widthMeters: lane.widthMeters,
      speedKmh: mpsToKmh(lane.speedMps),
      allow: lane.allow.join(','),
      laneClass: laneClassOf(lane.allow),
      editable: editable.get(lane.edgeId) ?? true,
    },
  }));
  return { type: 'FeatureCollection', features };
}

export function connectionSourceData(geometry: NetworkGeometry): OverlayCollection {
  const index = indexGeometry(geometry);
  const features: OverlayFeature[] = geometry.connections.map((connection) => {
    const from = index.laneById.get(connection.fromLaneId);
    return {
      type: 'Feature',
      id: connection.id,
      geometry: { type: 'LineString', coordinates: connection.shape.coordinates.map(copy) },
      properties: {
        fid: connection.id,
        kind: 'connection',
        junctionId: connection.junctionId,
        widthMeters: from?.widthMeters ?? FALLBACK_WIDTH_METERS,
        laneClass: from === undefined ? 'vehicle' : laneClassOf(from.allow),
        tls: connection.tlsId !== null,
        state: connection.state,
        direction: connection.direction,
      },
    };
  });
  return { type: 'FeatureCollection', features };
}

/** Junction polygons. A junction whose shape is `null` has no area and stays a point on `ed-junctions`. */
export function junctionShapeSourceData(geometry: NetworkGeometry): OverlayCollection {
  const features: OverlayFeature[] = [];
  for (const junction of geometry.junctions) {
    if (junction.shape === null) continue;
    features.push({
      type: 'Feature',
      id: junction.junctionId,
      geometry: {
        type: 'Polygon',
        coordinates: junction.shape.coordinates.map((ring) => ring.map(copy)),
      },
      properties: {
        fid: junction.junctionId,
        kind: 'junctionShape',
        junctionType: junction.type,
        signalized: junction.signalized,
      },
    });
  }
  return { type: 'FeatureCollection', features };
}
