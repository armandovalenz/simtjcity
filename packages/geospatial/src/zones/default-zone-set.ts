// Default_Zone_Set_Builder (geospatial-persistence Requirement 30, criteria 3 to 7; D-15).
//
// Pure function: the Feature_Index, the study area box and the Gateway_Tolerance of one network
// revision in, a Zone_Set input collection and the Default_Demand_Inputs gateway list out. It reads
// no clock, random source or environment variable, so the same inputs give byte-identical output.
import {
  MAX_ZONES,
  type AxisAlignedBox,
  type DefaultGatewayEdge,
  type GatewayDirection,
  type Position,
} from '@simtj/contracts';
import { boxExtent, type BoxExtent } from '../box.js';
import type { FeatureIndex, FeatureIndexEdge } from '../feature-index.js';
import { localFrame } from '../metric.js';
import { gatewayCandidateEdges } from './gateway-candidates.js';
import { DEFAULT_GATEWAY_TOLERANCE_METERS } from './zone-validator.js';

export type BoxSide = 'north' | 'east' | 'south' | 'west';
/** Fixed tie-break order of the box sides. */
export const BOX_SIDES: readonly BoxSide[] = Object.freeze(['north', 'east', 'south', 'west']);
/** A new group starts when the gap to the previous Gateway_Edge exceeds this (criterion 5). */
export const GATEWAY_GROUP_GAP_METERS = 150;
/** Depth of an exterior polygon beside its side, and padding along the side. */
export const EXTERIOR_DEPTH_METERS = 100;
export const EXTERIOR_PADDING_METERS = 10;
export const INTERNAL_ZONE_ID = 'zone-internal';
export const INTERNAL_ZONE_NAME = 'Zona de estudio';

const SIDE_LABEL: Readonly<Record<BoxSide, string>> = {
  north: 'norte',
  east: 'este',
  south: 'sur',
  west: 'oeste',
};

export interface DefaultZoneFeature {
  readonly type: 'Feature';
  readonly geometry: { readonly type: 'Polygon'; readonly coordinates: Position[][] };
  readonly properties: {
    readonly zoneId: string;
    readonly name: string;
    readonly kind: 'INTERNAL' | 'SURROUNDING';
    readonly gatewayEdgeIds: string[];
  };
}

export interface DefaultZoneSetInput {
  readonly featureIndex: Pick<FeatureIndex, 'edges'>;
  readonly studyArea: AxisAlignedBox;
  /** Default 15 (A-28). */
  readonly gatewayToleranceMeters?: number;
}

export interface DefaultZoneSet {
  /** A `CreateZoneSetRequest.zones` value: pass it to the Zone_Validator or the Zone_Set_Service. */
  readonly zones: { readonly type: 'FeatureCollection'; readonly features: DefaultZoneFeature[] };
  readonly internalZoneId: string;
  /** Sorted by `zoneId`, then `edgeId`. */
  readonly gatewayEdges: DefaultGatewayEdge[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function outsideBox(p: Position, box: BoxExtent): boolean {
  return p[0] < box.west || p[0] > box.east || p[1] < box.south || p[1] > box.north;
}

/** Where the polyline leaves or enters the box: the first segment whose ends differ in outside-ness. */
function crossingPoint(coordinates: readonly Position[], box: BoxExtent): Position | null {
  for (let i = 0; i < coordinates.length - 1; i += 1) {
    const a = coordinates[i] as Position;
    const b = coordinates[i + 1] as Position;
    if (outsideBox(a, box) === outsideBox(b, box)) continue;
    const [inside, outside] = outsideBox(a, box) ? [b, a] : [a, b];
    // Liang-Barsky exit parameter along inside -> outside.
    let tExit = 1;
    const dx = outside[0] - inside[0];
    const dy = outside[1] - inside[1];
    const limits: [number, number][] = [
      [dx, dx > 0 ? box.east - inside[0] : box.west - inside[0]],
      [dy, dy > 0 ? box.north - inside[1] : box.south - inside[1]],
    ];
    for (const [d, room] of limits) {
      if (d !== 0) tExit = Math.min(tExit, room / d);
    }
    tExit = Math.max(0, Math.min(1, tExit));
    return [inside[0] + tExit * dx, inside[1] + tExit * dy];
  }
  return null;
}

function nearestSide(
  point: Position,
  box: BoxExtent,
  frame: ReturnType<typeof localFrame>,
): BoxSide {
  const distances: Record<BoxSide, number> = {
    north: Math.abs(box.north - point[1]) * frame.metersPerDegreeLat,
    east: Math.abs(box.east - point[0]) * frame.metersPerDegreeLon,
    south: Math.abs(point[1] - box.south) * frame.metersPerDegreeLat,
    west: Math.abs(point[0] - box.west) * frame.metersPerDegreeLon,
  };
  let best: BoxSide = 'north';
  for (const side of BOX_SIDES) {
    if (distances[side] < distances[best]) best = side;
  }
  return best;
}

interface Gateway {
  readonly edgeId: string;
  readonly direction: GatewayDirection;
  readonly crossing: Position;
  /** Metres along the side: east-west position for north and south, north-south for east and west. */
  readonly along: number;
}

/** The Gateway_Edges of criterion 4, each with its side and crossing point. */
function gatewaysBySide(
  edges: readonly FeatureIndexEdge[],
  box: BoxExtent,
): Map<BoxSide, Gateway[]> {
  const frame = localFrame((box.south + box.north) / 2);
  const bySide = new Map<BoxSide, Gateway[]>();
  for (const edge of edges) {
    if (!edge.allowsVehicles) continue;
    const first = edge.coordinates[0];
    const last = edge.coordinates[edge.coordinates.length - 1];
    if (first === undefined || last === undefined) continue;
    const firstOutside = outsideBox(first, box);
    const lastOutside = outsideBox(last, box);
    if (firstOutside === lastOutside) continue; // both inside or both outside: not a crossing edge
    const crossing = crossingPoint(edge.coordinates, box);
    if (crossing === null) continue;
    const side = nearestSide(crossing, box, frame);
    const along =
      side === 'north' || side === 'south'
        ? (crossing[0] - box.west) * frame.metersPerDegreeLon
        : (crossing[1] - box.south) * frame.metersPerDegreeLat;
    const gateway: Gateway = {
      edgeId: edge.edgeId,
      direction: firstOutside ? 'IN' : 'OUT',
      crossing,
      along,
    };
    const list = bySide.get(side) ?? [];
    list.push(gateway);
    bySide.set(side, list);
  }
  for (const list of bySide.values()) {
    list.sort((a, b) => a.along - b.along || compareText(a.edgeId, b.edgeId));
  }
  return bySide;
}

function groupSide(list: readonly Gateway[]): Gateway[][] {
  const groups: Gateway[][] = [];
  let previous: Gateway | undefined;
  for (const gateway of list) {
    const current = groups[groups.length - 1];
    if (
      current === undefined ||
      previous === undefined ||
      gateway.along - previous.along > GATEWAY_GROUP_GAP_METERS
    ) {
      groups.push([gateway]);
    } else {
      current.push(gateway);
    }
    previous = gateway;
  }
  return groups;
}

/** Merges the two adjacent groups with the smallest gap on the side with the fewest edges. */
function mergeUntilWithinLimit(
  groupsBySide: Map<BoxSide, Gateway[][]>,
  maxSurrounding: number,
): void {
  const count = (): number => [...groupsBySide.values()].reduce((n, g) => n + g.length, 0);
  while (count() > maxSurrounding) {
    let chosen: BoxSide | null = null;
    let chosenEdges = Infinity;
    for (const side of BOX_SIDES) {
      const groups = groupsBySide.get(side);
      if (groups === undefined || groups.length < 2) continue;
      const edges = groups.reduce((n, g) => n + g.length, 0);
      if (edges < chosenEdges) {
        chosen = side;
        chosenEdges = edges;
      }
    }
    if (chosen === null) return;
    const groups = groupsBySide.get(chosen) as Gateway[][];
    let at = 0;
    let smallest = Infinity;
    for (let i = 0; i < groups.length - 1; i += 1) {
      const left = groups[i] as Gateway[];
      const right = groups[i + 1] as Gateway[];
      const gap = (right[0] as Gateway).along - (left[left.length - 1] as Gateway).along;
      if (gap < smallest) {
        smallest = gap;
        at = i;
      }
    }
    const merged = [...(groups[at] as Gateway[]), ...(groups[at + 1] as Gateway[])];
    groups.splice(at, 2, merged);
  }
}

/** The rectangle outside the box beside `side`, spanning the group's crossings. */
function exteriorRing(side: BoxSide, group: readonly Gateway[], box: BoxExtent): Position[] {
  const frame = localFrame((box.south + box.north) / 2);
  const depthLon = EXTERIOR_DEPTH_METERS / frame.metersPerDegreeLon;
  const depthLat = EXTERIOR_DEPTH_METERS / frame.metersPerDegreeLat;
  const padLon = EXTERIOR_PADDING_METERS / frame.metersPerDegreeLon;
  const padLat = EXTERIOR_PADDING_METERS / frame.metersPerDegreeLat;
  const lons = group.map((g) => g.crossing[0]);
  const lats = group.map((g) => g.crossing[1]);
  let west: number;
  let east: number;
  let south: number;
  let north: number;
  if (side === 'north' || side === 'south') {
    west = Math.max(box.west - padLon, Math.min(...lons) - padLon);
    east = Math.min(box.east + padLon, Math.max(...lons) + padLon);
    south = side === 'north' ? box.north : box.south - depthLat;
    north = side === 'north' ? box.north + depthLat : box.south;
  } else {
    south = Math.max(box.south - padLat, Math.min(...lats) - padLat);
    north = Math.min(box.north + padLat, Math.max(...lats) + padLat);
    west = side === 'east' ? box.east : box.west - depthLon;
    east = side === 'east' ? box.east + depthLon : box.west;
  }
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

/**
 * Builds the default Zone_Set input and gateway list (criteria 3 to 6). One Internal_Zone holds the
 * study area box ring; each group of Gateway_Edges on a box side becomes one Surrounding_Zone
 * outside that side. A network with no Gateway_Edge gives the Internal_Zone alone.
 */
export function buildDefaultZoneSet(input: DefaultZoneSetInput): DefaultZoneSet {
  const box = boxExtent(input.studyArea);
  const tolerance = input.gatewayToleranceMeters ?? DEFAULT_GATEWAY_TOLERANCE_METERS;
  const candidates = gatewayCandidateEdges(input.featureIndex, input.studyArea, tolerance);
  const bySide = gatewaysBySide(candidates, box);
  const groupsBySide = new Map<BoxSide, Gateway[][]>();
  for (const side of BOX_SIDES) {
    const list = bySide.get(side);
    if (list !== undefined && list.length > 0) groupsBySide.set(side, groupSide(list));
  }
  mergeUntilWithinLimit(groupsBySide, MAX_ZONES - 1);

  const internal: DefaultZoneFeature = {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [box.west, box.south],
          [box.east, box.south],
          [box.east, box.north],
          [box.west, box.north],
          [box.west, box.south],
        ],
      ],
    },
    properties: {
      zoneId: INTERNAL_ZONE_ID,
      name: INTERNAL_ZONE_NAME,
      kind: 'INTERNAL',
      gatewayEdgeIds: [],
    },
  };
  const features: DefaultZoneFeature[] = [internal];
  const gatewayEdges: DefaultGatewayEdge[] = [];
  for (const side of BOX_SIDES) {
    (groupsBySide.get(side) ?? []).forEach((group, index) => {
      const zoneId = `zone-gw-${side}-${String(index + 1)}`;
      const edgeIds = group.map((g) => g.edgeId).sort(compareText);
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [exteriorRing(side, group, box)] },
        properties: {
          zoneId,
          name: `Acceso ${SIDE_LABEL[side]} ${String(index + 1)}`,
          kind: 'SURROUNDING',
          gatewayEdgeIds: edgeIds,
        },
      });
      for (const gateway of group) {
        gatewayEdges.push({ edgeId: gateway.edgeId, zoneId, direction: gateway.direction });
      }
    });
  }
  gatewayEdges.sort((a, b) => compareText(a.zoneId, b.zoneId) || compareText(a.edgeId, b.edgeId));
  return {
    zones: { type: 'FeatureCollection', features },
    internalZoneId: INTERNAL_ZONE_ID,
    gatewayEdges,
  };
}
