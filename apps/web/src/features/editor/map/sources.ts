// Pure builders for the overlay's GeoJSON sources (design "Map overlay"). WGS84 `[longitude,
// latitude]` only (1.9); SUMO x/y never appears. Every call returns new objects, so a caller can
// hand the result to `setData` without sharing state with the last call.
import type { PatchSet, TrafficInput, ZoneSet } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import type { EffectiveNetwork, NetworkContext } from '@simtj/scenario-engine';
import type { LngLat } from './map-port';

export type Position = readonly [number, number];

export interface OverlayFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry:
    | { readonly type: 'LineString'; readonly coordinates: Position[] }
    | { readonly type: 'Point'; readonly coordinates: Position }
    | { readonly type: 'Polygon'; readonly coordinates: Position[][] };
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
  ctx: Pick<NetworkContext, 'edges'>,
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

/**
 * One point per intersection. `signalized` is the network revision's, or the Effective_Network's
 * when `signalized` is given, so a signal added in the draft is drawn and a removed one is not.
 */
export function junctionSourceData(
  roads: RoadsFeatureCollection,
  signalized?: ReadonlySet<string>,
): OverlayCollection {
  const features: OverlayFeature[] = [];
  for (const f of roads.features) {
    if (f.properties.kind !== 'junction' || f.geometry.type !== 'Point') continue;
    features.push({
      type: 'Feature',
      id: f.id,
      geometry: { type: 'Point', coordinates: copyPosition(f.geometry.coordinates) },
      properties: {
        fid: f.id,
        kind: 'junction',
        signalized: signalized === undefined ? f.properties.signalized : signalized.has(f.id),
      },
    });
  }
  return collection(features);
}

/**
 * One point per intersection whose signal this patch set adds or removes (Requirement 31).
 * `change` is `added` or `removed`, `mark` the "+" or "−" drawn on it, and `label` is `proposal`
 * when the operation's `opId` is in `proposalOpIds`, else `user`. A junction in `resetJunctionIds`
 * keeps its signal but its shared program is reset because another member of its group is
 * removed: `change` is `reset` and `mark` is `~`.
 */
export function signalChangeSourceData(
  roads: RoadsFeatureCollection,
  patch: PatchSet,
  proposalOpIds: ReadonlySet<string> = new Set(),
  resetJunctionIds: ReadonlySet<string> = new Set(),
): OverlayCollection {
  const positions = new Map<string, Position>();
  for (const f of roads.features) {
    if (f.properties.kind === 'junction' && f.geometry.type === 'Point') {
      positions.set(f.id, copyPosition(f.geometry.coordinates));
    }
  }
  const features: OverlayFeature[] = [];
  const seen = new Set<string>();
  for (const op of patch.operations) {
    if (op.type !== 'ADD_TRAFFIC_SIGNAL' && op.type !== 'REMOVE_TRAFFIC_SIGNAL') continue;
    const position = positions.get(op.junctionId);
    if (position === undefined || seen.has(op.junctionId)) continue;
    seen.add(op.junctionId);
    const added = op.type === 'ADD_TRAFFIC_SIGNAL';
    features.push({
      type: 'Feature',
      id: op.junctionId,
      geometry: { type: 'Point', coordinates: position },
      properties: {
        fid: op.junctionId,
        kind: 'signalChange',
        change: added ? 'added' : 'removed',
        mark: added ? '+' : '\u2212',
        label: proposalOpIds.has(op.opId) ? 'proposal' : 'user',
        opId: op.opId,
      },
    });
  }
  for (const junctionId of [...resetJunctionIds].sort()) {
    const position = positions.get(junctionId);
    if (position === undefined || seen.has(junctionId)) continue;
    seen.add(junctionId);
    features.push({
      type: 'Feature',
      id: junctionId,
      geometry: { type: 'Point', coordinates: position },
      properties: {
        fid: junctionId,
        kind: 'signalChange',
        change: 'reset',
        mark: '~',
        label: 'user',
        opId: null,
      },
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

// --- Zones, gateways, desire lines and the study area box (Requirements 18, 19, 21, 23) --------
// Pure, like the network sources. Zone polygons keep their stored ring; gateway markers sit at the
// end of the gateway edge closer to the study area box ring (19.8, 21.5).

export interface BoxExtentLike {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** `fid` = `zoneId`; `kind` and `name` drive the hatch, the dash and the label (19.5, 19.6). */
export interface ZoneLabelPlan {
  /** The text drawn at the zone: its name, and the "{n} entrances, {m} exits" badge on a second line. */
  readonly text: string;
  /** False when the Label_Budget dropped this zone's label (R9.4). */
  readonly labeled: boolean;
}

export function zoneSourceData(
  zs: ZoneSet,
  labels: ReadonlyMap<string, ZoneLabelPlan> = new Map(),
): OverlayCollection {
  return collection(
    zs.features.map((zone) => ({
      type: 'Feature' as const,
      id: zone.properties.zoneId,
      geometry: {
        type: 'Polygon' as const,
        coordinates: zone.geometry.coordinates.map((ring) => ring.map(copyPosition)),
      },
      properties: {
        fid: zone.properties.zoneId,
        kind: zone.properties.kind,
        name: zone.properties.name,
        text: labels.get(zone.properties.zoneId)?.text ?? zone.properties.name,
        labeled: labels.get(zone.properties.zoneId)?.labeled ?? true,
      },
    })),
  );
}

/** Distance in degrees from a point to the box ring: 0 on the ring, positive inside and outside. */
export function distanceToBoxRing(p: Position, box: BoxExtentLike): number {
  const [x, y] = p;
  const inside = x >= box.west && x <= box.east && y >= box.south && y <= box.north;
  if (inside) return Math.min(x - box.west, box.east - x, y - box.south, box.north - y);
  const dx = Math.max(box.west - x, 0, x - box.east);
  const dy = Math.max(box.south - y, 0, y - box.north);
  return Math.hypot(dx, dy);
}

/** The end of a polyline that is closer to the box ring; the first end on a tie. */
export function gatewayEnd(line: readonly Position[], box: BoxExtentLike): Position | null {
  const first = line[0];
  const last = line[line.length - 1];
  if (first === undefined || last === undefined) return null;
  return distanceToBoxRing(last, box) < distanceToBoxRing(first, box) ? last : first;
}

export interface GatewayLabels {
  /** "Entrance or exit road of {zoneName}" with the name filled; read by the popover only. */
  readonly gateway: (zoneName: string) => string;
  readonly enters: string;
  readonly leaves: string;
}

/**
 * One diamond per Gateway_Edge of a Surrounding_Zone and one ▶ or ◀ marker per Traffic_Input
 * direction (19.8, 21.5). The markers are icons only: `label` and `zoneName` feed the hover and
 * focus popover and no text layer (scenario-setup-ux R9.1, R9.3). `fid` is unique per feature.
 */
export function gatewaySourceData(
  zs: ZoneSet,
  geometries: ReadonlyMap<string, readonly Position[]>,
  box: BoxExtentLike,
  inputs: readonly TrafficInput[],
  labels: GatewayLabels,
): OverlayCollection {
  const features: OverlayFeature[] = [];
  for (const zone of zs.features) {
    if (zone.properties.kind !== 'SURROUNDING') continue;
    for (const edgeId of zone.properties.gatewayEdgeIds) {
      const line = geometries.get(edgeId);
      const end = line === undefined ? null : gatewayEnd(line, box);
      if (end === null) continue;
      features.push({
        type: 'Feature',
        id: `gateway:${edgeId}`,
        geometry: { type: 'Point', coordinates: copyPosition(end) },
        properties: {
          fid: `gateway:${edgeId}`,
          kind: 'gateway',
          edgeId,
          zoneId: zone.properties.zoneId,
          zoneName: zone.properties.name,
          label: labels.gateway(zone.properties.name),
        },
      });
      const input = inputs.find((i) => i.edgeId === edgeId && i.zoneId === zone.properties.zoneId);
      if (input === undefined) continue;
      const marks: Array<'source' | 'sink'> =
        input.direction === 'BOTH'
          ? ['source', 'sink']
          : input.direction === 'SOURCE'
            ? ['source']
            : ['sink'];
      marks.forEach((mark, slot) => {
        features.push({
          type: 'Feature',
          id: `input:${edgeId}:${mark}`,
          geometry: { type: 'Point', coordinates: copyPosition(end) },
          properties: {
            fid: `input:${edgeId}:${mark}`,
            kind: 'input',
            edgeId,
            zoneId: zone.properties.zoneId,
            zoneName: zone.properties.name,
            direction: mark === 'source' ? 'SOURCE' : 'SINK',
            label: mark === 'source' ? labels.enters : labels.leaves,
            slot,
          },
        });
      });
    }
  }
  return collection(features);
}

export interface DesireLineInput {
  readonly lineId: string;
  readonly originZoneId: string;
  readonly destinationZoneId: string;
  readonly volume: number;
  readonly through: boolean;
}

/** Initial compass bearing from `a` to `b`, degrees clockwise from north, for the arrowhead. */
export function bearingDegrees(a: Position, b: Position): number {
  const toRad = Math.PI / 180;
  const [lon1, lat1] = [a[0] * toRad, a[1] * toRad];
  const [lon2, lat2] = [b[0] * toRad, b[1] * toRad];
  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  return (Math.atan2(y, x) / toRad + 360) % 360;
}

/**
 * One LineString per drawn Desire_Line from the origin to the destination centroid, with `widthPx`,
 * `bearing` and `through`, and one arrowhead Point at the destination (23.2 to 23.4). A line whose
 * width is `null` (no volume) or whose centroids are unknown is not drawn.
 */
export function desireLineSourceData(
  lines: readonly DesireLineInput[],
  centroids: ReadonlyMap<string, Position>,
  width: (volume: number, maxVolume: number) => number | null,
): OverlayCollection {
  const maxVolume = lines.reduce((m, l) => Math.max(m, l.volume), 0);
  const features: OverlayFeature[] = [];
  for (const line of lines) {
    const from = centroids.get(line.originZoneId);
    const to = centroids.get(line.destinationZoneId);
    const widthPx = width(line.volume, maxVolume);
    if (from === undefined || to === undefined || widthPx === null) continue;
    const bearing = bearingDegrees(from, to);
    features.push({
      type: 'Feature',
      id: line.lineId,
      geometry: { type: 'LineString', coordinates: [copyPosition(from), copyPosition(to)] },
      properties: {
        fid: line.lineId,
        kind: 'line',
        widthPx,
        bearing,
        through: line.through,
        volume: line.volume,
      },
    });
    features.push({
      type: 'Feature',
      id: `arrow:${line.lineId}`,
      geometry: { type: 'Point', coordinates: copyPosition(to) },
      properties: {
        fid: `arrow:${line.lineId}`,
        kind: 'arrow',
        widthPx,
        bearing,
        through: line.through,
      },
    });
  }
  return collection(features);
}

const ring = (b: BoxExtentLike): Position[] => [
  [b.west, b.south],
  [b.east, b.south],
  [b.east, b.north],
  [b.west, b.north],
  [b.west, b.south],
];

/**
 * The Fixture_Boundary outline, a mask that dims the map outside it (a world polygon with the
 * fixture as a hole), and the Box_Draft drawn `valid` (solid) or invalid (dashed) (18.3, 18.10 to
 * 18.13). Without a draft only the fixture is drawn.
 */
export interface BoxSourceOptions {
  /** "0.58 km² of 4 km² allowed", already translated; drawn at the box's north-east corner (R13.2). */
  readonly sizeText?: string | undefined;
  /** The eight resize handles are drawn only for a user who can edit the box (R13.4, R13.18). */
  readonly handles?: readonly (readonly [string, Position])[];
}

export function boxSourceData(
  draft: BoxExtentLike | null,
  fixture: BoxExtentLike,
  valid: boolean,
  options: BoxSourceOptions = {},
): OverlayCollection {
  const world: Position[] = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  const features: OverlayFeature[] = [
    {
      type: 'Feature',
      id: 'fixture-mask',
      geometry: { type: 'Polygon', coordinates: [world, [...ring(fixture)].reverse()] },
      properties: { fid: 'fixture-mask', kind: 'mask' },
    },
    {
      type: 'Feature',
      id: 'fixture',
      geometry: { type: 'LineString', coordinates: ring(fixture) },
      properties: { fid: 'fixture', kind: 'fixture' },
    },
  ];
  if (draft !== null) {
    features.push({
      type: 'Feature',
      id: 'box-fill',
      geometry: { type: 'Polygon', coordinates: [ring(draft)] },
      properties: { fid: 'box-fill', kind: 'boxFill', valid },
    });
    features.push({
      type: 'Feature',
      id: 'box',
      geometry: { type: 'LineString', coordinates: ring(draft) },
      properties: { fid: 'box', kind: 'box', valid },
    });
    if (options.sizeText !== undefined) {
      features.push({
        type: 'Feature',
        id: 'box-size',
        geometry: { type: 'Point', coordinates: [draft.east, draft.north] },
        properties: { fid: 'box-size', kind: 'size', text: options.sizeText },
      });
    }
    for (const [handle, at] of options.handles ?? []) {
      features.push({
        type: 'Feature',
        id: `handle:${handle}`,
        geometry: { type: 'Point', coordinates: [at[0], at[1]] },
        properties: { fid: `handle:${handle}`, kind: 'handle', handle },
      });
    }
  }
  return collection(features);
}

/** One Point per vertex of the selected zone's draft, id `v<index>` (the drag handles, 20.5). */
export function zoneVertexSourceData(vertices: readonly Position[]): OverlayCollection {
  return collection(
    vertices.map((position, i) => ({
      type: 'Feature',
      id: `v${String(i)}`,
      geometry: { type: 'Point', coordinates: [position[0], position[1]] },
      properties: { fid: `v${String(i)}`, index: i },
    })),
  );
}
