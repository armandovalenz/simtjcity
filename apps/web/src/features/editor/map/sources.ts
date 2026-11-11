// Pure builders for the overlay's GeoJSON sources (design "Map overlay"). WGS84 `[longitude,
// latitude]` only (1.9); SUMO x/y never appears. Every call returns new objects, so a caller can
// hand the result to `setData` without sharing state with the last call.
import type { PatchSet } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import type { EffectiveNetwork, NetworkContext } from '@simtj/scenario-engine';
import type { LngLat } from './map-port';

export type Position = readonly [number, number];

export interface OverlayFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry:
    | { readonly type: 'LineString'; readonly coordinates: Position[] }
    | { readonly type: 'Point'; readonly coordinates: Position };
  readonly properties: Readonly<Record<string, string | number | boolean | null>>;
}

export interface OverlayCollection {
  readonly type: 'FeatureCollection';
  readonly features: OverlayFeature[];
}

const collection = (features: OverlayFeature[]): OverlayCollection => ({
  type: 'FeatureCollection',
  features,
});

const copyPosition = (p: readonly number[]): Position => [p[0] as number, p[1] as number];

/** Edge geometries by `edgeId`, built once per load. */
export function edgeGeometries(roads: RoadsFeatureCollection): Map<string, Position[]> {
  const out = new Map<string, Position[]>();
  for (const f of roads.features) {
    if (f.properties.kind === 'edge' && f.geometry.type === 'LineString') {
      out.set(f.id, f.geometry.coordinates.map(copyPosition));
    }
  }
  return out;
}

/** Stop positions by `stopId`. */
export function stopPositions(roads: RoadsFeatureCollection): Map<string, Position> {
  const out = new Map<string, Position>();
  for (const f of roads.features) {
    if (f.properties.kind === 'stop' && f.geometry.type === 'Point') {
      out.set(f.id, copyPosition(f.geometry.coordinates));
    }
  }
  return out;
}

/** `fid` = `edgeId`; `canonical` marks the edge a direction operation targets; `editable` = in study area. */
export function edgeSourceData(
  roads: RoadsFeatureCollection,
  ctx: NetworkContext,
): OverlayCollection {
  const features: OverlayFeature[] = [];
  for (const f of roads.features) {
    if (f.properties.kind !== 'edge' || f.geometry.type !== 'LineString') continue;
    const info = ctx.edges.get(f.id);
    features.push({
      type: 'Feature',
      id: f.id,
      geometry: { type: 'LineString', coordinates: f.geometry.coordinates.map(copyPosition) },
      properties: {
        fid: f.id,
        kind: 'edge',
        canonical: info === undefined ? true : info.canonicalEdgeId === f.id,
        editable: f.properties.inStudyArea,
        laneCount: f.properties.laneCount,
        name: f.properties.name ?? null,
      },
    });
  }
  return collection(features);
}

export function junctionSourceData(roads: RoadsFeatureCollection): OverlayCollection {
  const features: OverlayFeature[] = [];
  for (const f of roads.features) {
    if (f.properties.kind !== 'junction' || f.geometry.type !== 'Point') continue;
    features.push({
      type: 'Feature',
      id: f.id,
      geometry: { type: 'Point', coordinates: copyPosition(f.geometry.coordinates) },
      properties: { fid: f.id, kind: 'junction', signalized: f.properties.signalized },
    });
  }
  return collection(features);
}

export function stopSourceData(roads: RoadsFeatureCollection): OverlayCollection {
  const features: OverlayFeature[] = [];
  for (const f of roads.features) {
    if (f.properties.kind !== 'stop' || f.geometry.type !== 'Point') continue;
    features.push({
      type: 'Feature',
      id: f.id,
      geometry: { type: 'Point', coordinates: copyPosition(f.geometry.coordinates) },
      properties: { fid: f.id, kind: 'stop', edgeId: f.properties.edgeId },
    });
  }
  return collection(features);
}

/**
 * One feature per changed canonical edge, drawn in the direction of travel: coordinates reversed
 * for `ONE_WAY_REVERSE`, `TWO_WAY` keeps the stored order and gets the double arrow. `label` is
 * `proposal` when the operation's `opId` is in `proposalOpIds`, else `user` (17.6, 17.7).
 */
export function changeSourceData(
  geometries: ReadonlyMap<string, readonly Position[]>,
  ctx: NetworkContext,
  eff: EffectiveNetwork,
  patch: PatchSet,
  proposalOpIds: ReadonlySet<string> = new Set(),
): OverlayCollection {
  const features: OverlayFeature[] = [];
  const seen = new Set<string>();
  for (const op of patch.operations) {
    if (op.type !== 'SET_EDGE_DIRECTION' && op.type !== 'REVERSE_DIRECTION') continue;
    const edgeId = op.edgeId;
    const info = ctx.edges.get(edgeId);
    const geometry = geometries.get(edgeId);
    const direction = eff.direction.get(edgeId);
    if (info === undefined || geometry === undefined || direction === undefined || seen.has(edgeId))
      continue;
    if (direction === info.baseDirection) continue;
    seen.add(edgeId);
    const coordinates = geometry.map(copyPosition);
    if (direction === 'ONE_WAY_REVERSE') coordinates.reverse();
    features.push({
      type: 'Feature',
      id: edgeId,
      geometry: { type: 'LineString', coordinates },
      properties: {
        fid: edgeId,
        kind: 'change',
        direction,
        double: direction === 'TWO_WAY',
        label: proposalOpIds.has(op.opId) ? 'proposal' : 'user',
        opId: op.opId,
      },
    });
  }
  return collection(features);
}

/** One line per effective transit route through its stops, in travel order. */
export function routeSourceData(
  roads: RoadsFeatureCollection,
  eff: EffectiveNetwork,
): OverlayCollection {
  const positions = stopPositions(roads);
  const features: OverlayFeature[] = [];
  for (const [routeId, route] of eff.transitRoutes) {
    const coordinates: Position[] = [];
    for (const stopId of route.stopIds) {
      const p = positions.get(stopId);
      if (p !== undefined) coordinates.push(copyPosition(p));
    }
    if (coordinates.length < 2) continue;
    features.push({
      type: 'Feature',
      id: routeId,
      geometry: { type: 'LineString', coordinates },
      properties: {
        fid: routeId,
        kind: 'route',
        name: route.name ?? routeId,
        headwayMinutes: route.headwayMinutes,
      },
    });
  }
  return collection(features);
}

/** The bounding box of the named edges, junctions and stops, or null when none resolves. */
export function boundsOfFeatures(
  roads: RoadsFeatureCollection,
  ids: readonly string[],
): readonly [LngLat, LngLat] | null {
  const wanted = new Set(ids);
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const include = (p: readonly number[]): void => {
    const lon = p[0] as number;
    const lat = p[1] as number;
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  };
  for (const f of roads.features) {
    if (!wanted.has(f.id)) continue;
    if (f.geometry.type === 'Point') include(f.geometry.coordinates);
    else for (const p of f.geometry.coordinates) include(p);
  }
  if (!Number.isFinite(west)) return null;
  return [
    [west, south],
    [east, north],
  ];
}
