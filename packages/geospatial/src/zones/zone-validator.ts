// Zone_Validator (Requirement 26.5, 26.7 to 26.18; design "Zone_Validator").
import {
  MAX_EDGES_PER_ZONE,
  MAX_POLYGON_VERTICES,
  MAX_ZONES,
  SERVICE_REGION_BBOX_WGS84,
  type AxisAlignedBox,
  type FieldErrorCode,
  type NetworkIdIndex,
  type Polygon,
  type Position,
} from '@simtj/contracts';
import { boxExtent, isInsideBox, ringSelfIntersects, type BoxExtent } from '../box.js';
import type { FeatureIndex, FeatureIndexEdge } from '../feature-index.js';
import { localFrame } from '../metric.js';
import { AREA_EPSILON_DEG2, clipToBox, polygonArea } from './polygon-ops.js';
import { deriveZoneMemberEdges } from './zone-edge-deriver.js';

/** Zone validation failure codes: the subset of contract `FieldErrorCode` this validator emits. */
export type ZoneFailureCode =
  | 'INVALID_POLYGON'
  | 'SELF_INTERSECTING'
  | 'OUTSIDE_SERVICE_REGION'
  | 'INTERNAL_ZONE_OUTSIDE_STUDY_AREA'
  | 'SURROUNDING_ZONE_INSIDE_STUDY_AREA'
  | 'GATEWAY_EDGE_UNKNOWN'
  | 'GATEWAY_EDGE_NOT_ON_BOUNDARY'
  | 'DUPLICATE_ZONE_ID'
  | 'DUPLICATE_ZONE_NAME'
  | 'TOO_MANY_ZONES'
  | 'ZONE_HAS_NO_EDGES'
  | 'ZONE_TOO_MANY_EDGES';

// Compile-time check that every code above is a contract field code.
export type ZoneFailureCodeIsContractCode = ZoneFailureCode extends FieldErrorCode ? true : never;

/** `path` is `/zones/features/{i}`, or `/zones/features` for `TOO_MANY_ZONES`. */
export interface ZoneFailure {
  readonly path: string;
  readonly code: ZoneFailureCode;
  readonly edgeId?: string;
}

export interface ValidatedZone {
  readonly zoneId: string;
  readonly name: string;
  readonly kind: 'INTERNAL' | 'SURROUNDING';
  readonly geometry: Polygon;
  readonly gatewayEdgeIds: string[];
  readonly sourceEdgeIds: string[];
  readonly sinkEdgeIds: string[];
}

export interface ZoneValidatorInput {
  readonly zones: unknown;
  readonly studyArea: AxisAlignedBox;
  readonly networkIdIndex: NetworkIdIndex;
  readonly featureIndex: FeatureIndex;
  /** Default 15 (A-28). */
  readonly gatewayToleranceMeters?: number;
}

export type ZoneValidatorResult =
  | { readonly ok: true; readonly zones: ValidatedZone[] }
  | { readonly ok: false; readonly failures: ZoneFailure[] };

export const DEFAULT_GATEWAY_TOLERANCE_METERS = 15;

const ZONES_PATH = '/zones/features';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFinitePosition(value: unknown): value is Position {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

/** Check 7: a Polygon with closed rings of at least 4 finite positions, within the vertex cap. */
function asValidPolygon(geometry: unknown): Polygon | null {
  if (!isRecord(geometry) || geometry['type'] !== 'Polygon') return null;
  const rings = geometry['coordinates'];
  if (!Array.isArray(rings) || rings.length === 0) return null;
  let total = 0;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) return null;
    total += ring.length;
    if (total > MAX_POLYGON_VERTICES) return null;
    if (!ring.every(isFinitePosition)) return null;
    const first = ring[0] as Position;
    const last = ring[ring.length - 1] as Position;
    if (first[0] !== last[0] || first[1] !== last[1]) return null;
  }
  return { type: 'Polygon', coordinates: rings as Position[][] };
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function nameKey(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('und').normalize('NFC');
}

type Point = readonly [number, number];

function cross(o: Point, a: Point, b: Point): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function pointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(
    pointToSegment(a, c, d),
    pointToSegment(b, c, d),
    pointToSegment(c, a, b),
    pointToSegment(d, a, b),
  );
}

/** Minimum distance in metres from an edge polyline to the four box sides, in the local frame at the box centre latitude. */
export function distanceToBoxRingMeters(edge: FeatureIndexEdge, box: BoxExtent): number {
  const frame = localFrame((box.south + box.north) / 2);
  const toMeters = (p: Position): Point => [
    (p[0] - box.west) * frame.metersPerDegreeLon,
    (p[1] - box.south) * frame.metersPerDegreeLat,
  ];
  const corners: Point[] = [
    toMeters([box.west, box.south]),
    toMeters([box.east, box.south]),
    toMeters([box.east, box.north]),
    toMeters([box.west, box.north]),
  ];
  const line = edge.coordinates.map(toMeters);
  let best = Infinity;
  for (let i = 0; i < line.length; i += 1) {
    const a = line[i] as Point;
    const b = line[i + 1] ?? a;
    for (let k = 0; k < 4; k += 1) {
      best = Math.min(
        best,
        segmentDistance(a, b, corners[k] as Point, corners[(k + 1) % 4] as Point),
      );
    }
  }
  return best;
}

/** Interior overlap of the polygon with the box: clipped outer area minus clipped hole areas. */
function interiorIntersectsBox(polygon: Polygon, box: BoxExtent): boolean {
  const [outer, ...holes] = polygon.coordinates;
  if (outer === undefined) return false;
  const clippedOuter = clipToBox(outer, box);
  if (clippedOuter.length === 0) return false;
  const clipped: Polygon = {
    type: 'Polygon',
    coordinates: [
      clippedOuter,
      ...holes.map((hole) => clipToBox(hole, box)).filter((r) => r.length > 0),
    ],
  };
  return polygonArea(clipped) > AREA_EPSILON_DEG2;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortFailures(failures: ZoneFailure[]): ZoneFailure[] {
  return failures.sort(
    (a, b) =>
      compareText(a.path, b.path) ||
      compareText(a.code, b.code) ||
      compareText(a.edgeId ?? '', b.edgeId ?? ''),
  );
}

export function validateZones(input: ZoneValidatorInput): ZoneValidatorResult {
  const failures: ZoneFailure[] = [];
  const box = boxExtent(input.studyArea);
  const tolerance = input.gatewayToleranceMeters ?? DEFAULT_GATEWAY_TOLERANCE_METERS;
  const [regionWest, regionSouth, regionEast, regionNorth] = SERVICE_REGION_BBOX_WGS84;
  const knownEdges = new Set(input.networkIdIndex.edgeIds);
  const featureEdges = new Map(input.featureIndex.edges.map((edge) => [edge.edgeId, edge]));

  const collection = input.zones;
  const allFeatures: unknown = isRecord(collection) ? collection['features'] : undefined;
  if (!Array.isArray(allFeatures)) {
    // Not a FeatureCollection: contract validation (26.1) normally rejects this first.
    return { ok: false, failures: [{ path: ZONES_PATH, code: 'INVALID_POLYGON' }] };
  }
  if (allFeatures.length > MAX_ZONES) failures.push({ path: ZONES_PATH, code: 'TOO_MANY_ZONES' });
  const features: unknown[] = (allFeatures as unknown[]).slice(0, MAX_ZONES);

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const validated: ValidatedZone[] = [];

  features.forEach((feature, index) => {
    const path = `${ZONES_PATH}/${String(index)}`;
    const fail = (code: ZoneFailureCode, extra: { edgeId?: string } = {}) => {
      failures.push({ path, code, ...extra });
    };
    const record = isRecord(feature) ? feature : {};
    const properties = isRecord(record['properties']) ? record['properties'] : {};
    const zoneId = typeof properties['zoneId'] === 'string' ? properties['zoneId'] : null;
    const name = typeof properties['name'] === 'string' ? properties['name'] : null;
    const kind =
      properties['kind'] === 'INTERNAL' || properties['kind'] === 'SURROUNDING'
        ? properties['kind']
        : null;
    const gateways = [...new Set(stringList(properties['gatewayEdgeIds']))].sort();

    // 7 INVALID_POLYGON
    const polygon = asValidPolygon(record['geometry']);
    if (polygon === null) fail('INVALID_POLYGON');

    if (polygon !== null) {
      // 8 SELF_INTERSECTING
      if (polygon.coordinates.some((ring) => ringSelfIntersects(ring))) fail('SELF_INTERSECTING');
      // 9 OUTSIDE_SERVICE_REGION
      const outside = polygon.coordinates.some((ring) =>
        ring.some(
          (p) => p[0] < regionWest || p[0] > regionEast || p[1] < regionSouth || p[1] > regionNorth,
        ),
      );
      if (outside) fail('OUTSIDE_SERVICE_REGION');
      // 10 INTERNAL_ZONE_OUTSIDE_STUDY_AREA
      if (kind === 'INTERNAL' && !isInsideBox(polygon, box)) {
        fail('INTERNAL_ZONE_OUTSIDE_STUDY_AREA');
      }
      // 11 SURROUNDING_ZONE_INSIDE_STUDY_AREA
      if (kind === 'SURROUNDING' && interiorIntersectsBox(polygon, box)) {
        fail('SURROUNDING_ZONE_INSIDE_STUDY_AREA');
      }
    }

    if (kind === 'SURROUNDING') {
      for (const edgeId of gateways) {
        // 12 GATEWAY_EDGE_UNKNOWN (once per ID)
        if (!knownEdges.has(edgeId)) {
          fail('GATEWAY_EDGE_UNKNOWN', { edgeId });
          continue;
        }
        // 13 GATEWAY_EDGE_NOT_ON_BOUNDARY; an edge with no Feature_Index geometry cannot be shown to lie on the boundary.
        const edge = featureEdges.get(edgeId);
        if (edge === undefined || distanceToBoxRingMeters(edge, box) > tolerance) {
          fail('GATEWAY_EDGE_NOT_ON_BOUNDARY', { edgeId });
        }
      }
    }

    // 14 DUPLICATE_ZONE_ID / DUPLICATE_ZONE_NAME (second and later occurrences)
    if (zoneId !== null) {
      if (seenIds.has(zoneId)) fail('DUPLICATE_ZONE_ID');
      else seenIds.add(zoneId);
    }
    if (name !== null) {
      const key = nameKey(name);
      if (seenNames.has(key)) fail('DUPLICATE_ZONE_NAME');
      else seenNames.add(key);
    }

    // 16 ZONE_HAS_NO_EDGES, 17 ZONE_TOO_MANY_EDGES.
    let edges: string[] | null = null;
    if (kind === 'SURROUNDING') edges = gateways;
    else if (kind === 'INTERNAL' && polygon !== null) {
      edges = deriveZoneMemberEdges(polygon, input.featureIndex);
    }
    if (edges !== null) {
      if (edges.length === 0) fail('ZONE_HAS_NO_EDGES');
      else if (edges.length > MAX_EDGES_PER_ZONE) {
        fail('ZONE_TOO_MANY_EDGES');
      }
    }

    if (polygon !== null && zoneId !== null && name !== null && kind !== null && edges !== null) {
      validated.push({
        zoneId,
        name,
        kind,
        geometry: polygon,
        gatewayEdgeIds: kind === 'SURROUNDING' ? [...edges] : [],
        sourceEdgeIds: [...edges],
        sinkEdgeIds: [...edges],
      });
    }
  });

  if (failures.length > 0) return { ok: false, failures: sortFailures(failures) };
  // A feature missing zoneId, name or kind cannot be validated: contract validation (26.1) rejects it first.
  if (validated.length !== features.length) {
    return { ok: false, failures: [{ path: ZONES_PATH, code: 'INVALID_POLYGON' }] };
  }
  return { ok: true, zones: validated };
}
