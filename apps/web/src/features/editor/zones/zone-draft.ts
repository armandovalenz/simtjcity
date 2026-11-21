// Zone_Draft (2d-editor design "Zones", Requirements 20.3 to 20.10, 20.17). Pure: no DOM, no
// network. A draft is the zones the user is editing; `toCreateZoneSetRequest` closes each ring and
// produces exactly the `CreateZoneSetRequest` the contract defines. Vertices are WGS84
// `[longitude, latitude]`, an open ring (the closing vertex is added on the way out).
import { BOUNDS, type CreateZoneSetRequest, type ZoneKind } from '@simtj/contracts';

export type Position = readonly [number, number];

export interface ZoneDraftZone {
  readonly zoneId: string;
  readonly name: string;
  readonly kind: ZoneKind;
  readonly vertices: readonly Position[];
  readonly gatewayEdgeIds: readonly string[];
}

export interface ZoneDraft {
  readonly parentZoneSetRevisionId: string | null;
  readonly zones: readonly ZoneDraftZone[];
}

export const MIN_VERTICES = 3;
export const EMPTY_ZONE_DRAFT: ZoneDraft = Object.freeze({
  parentZoneSetRevisionId: null,
  zones: [],
});

export type VertexOp =
  | { readonly kind: 'add'; readonly after: number; readonly at: Position }
  | { readonly kind: 'remove'; readonly index: number }
  | { readonly kind: 'move'; readonly index: number; readonly to: Position }
  | { readonly kind: 'up' | 'down'; readonly index: number };

export type VertexOpResult =
  | { readonly ok: true; readonly zone: ZoneDraftZone }
  | { readonly ok: false; readonly reason: 'MIN_VERTICES' | 'OUT_OF_RANGE' };

function inRange(p: Position): boolean {
  const [lon, lat] = p;
  return (
    Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90
  );
}

const samePosition = (a: Position, b: Position): boolean => a[0] === b[0] && a[1] === b[1];

/** True when no two consecutive vertices (including last to first) are equal. */
function distinctConsecutive(v: readonly Position[]): boolean {
  return v.every((p, i) => {
    const next = v[(i + 1) % v.length];
    return next === undefined || !samePosition(p, next);
  });
}

function withVertices(zone: ZoneDraftZone, vertices: readonly Position[]): VertexOpResult {
  if (vertices.length < MIN_VERTICES) return { ok: false, reason: 'MIN_VERTICES' };
  if (!vertices.every(inRange) || !distinctConsecutive(vertices)) {
    return { ok: false, reason: 'OUT_OF_RANGE' };
  }
  return { ok: true, zone: { ...zone, vertices } };
}

/** One vertex edit (20.7). A polygon keeps at least three distinct vertices, all in range. */
export function applyVertexOp(zone: ZoneDraftZone, op: VertexOp): VertexOpResult {
  const v = [...zone.vertices];
  switch (op.kind) {
    case 'add': {
      if (!inRange(op.at)) return { ok: false, reason: 'OUT_OF_RANGE' };
      v.splice(Math.min(Math.max(op.after + 1, 0), v.length), 0, op.at);
      return withVertices(zone, v);
    }
    case 'remove': {
      if (op.index < 0 || op.index >= v.length) return { ok: true, zone };
      v.splice(op.index, 1);
      return withVertices(zone, v);
    }
    case 'move': {
      if (op.index < 0 || op.index >= v.length) return { ok: true, zone };
      if (!inRange(op.to)) return { ok: false, reason: 'OUT_OF_RANGE' };
      v[op.index] = op.to;
      return withVertices(zone, v);
    }
    case 'up':
    case 'down': {
      const other = op.kind === 'up' ? op.index - 1 : op.index + 1;
      if (op.index < 0 || op.index >= v.length || other < 0 || other >= v.length) {
        return { ok: true, zone };
      }
      const a = v[op.index] as Position;
      v[op.index] = v[other] as Position;
      v[other] = a;
      return withVertices(zone, v);
    }
  }
}

/** An internal zone has no gateway road segments (20.10): changing to it clears them. */
export function setZoneKind(
  zone: ZoneDraftZone,
  kind: ZoneKind,
): { readonly zone: ZoneDraftZone; readonly gatewaysCleared: boolean } {
  if (kind === zone.kind) return { zone, gatewaysCleared: false };
  const cleared = kind === 'INTERNAL' && zone.gatewayEdgeIds.length > 0;
  return {
    zone: { ...zone, kind, gatewayEdgeIds: kind === 'INTERNAL' ? [] : zone.gatewayEdgeIds },
    gatewaysCleared: cleared,
  };
}

/** A fresh `zone-xxxxxxxx` ID that is not in `taken` (20.8). `random` is injected. */
export function newZoneId(taken: ReadonlySet<string>, random: () => number): string {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const id = `zone-${Math.floor(random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0')}`;
    if (!taken.has(id)) return id;
  }
  // Practically unreachable; a counter keeps the function total.
  let n = taken.size;
  while (taken.has(`zone-${String(n)}`)) n += 1;
  return `zone-${String(n)}`;
}

/** A small square of vertices around `center`, counterclockwise from the south-west corner. */
export function squareAround(center: Position, halfSideDegrees: number): readonly Position[] {
  const [lon, lat] = center;
  const d = halfSideDegrees;
  return [
    [lon - d, lat - d],
    [lon + d, lat - d],
    [lon + d, lat + d],
    [lon - d, lat + d],
  ];
}

export function addZone(draft: ZoneDraft, zone: ZoneDraftZone): ZoneDraft {
  if (draft.zones.length >= BOUNDS.MAX_ZONES) return draft;
  return { ...draft, zones: [...draft.zones, zone] };
}

export function updateZone(
  draft: ZoneDraft,
  zoneId: string,
  fn: (z: ZoneDraftZone) => ZoneDraftZone,
): ZoneDraft {
  return { ...draft, zones: draft.zones.map((z) => (z.zoneId === zoneId ? fn(z) : z)) };
}

export function removeZone(draft: ZoneDraft, zoneId: string): ZoneDraft {
  return { ...draft, zones: draft.zones.filter((z) => z.zoneId !== zoneId) };
}

/** Links a road segment to a surrounding zone. Internal zones never take gateways (20.10). */
export function linkGateway(zone: ZoneDraftZone, edgeId: string): ZoneDraftZone {
  if (zone.kind !== 'SURROUNDING' || zone.gatewayEdgeIds.includes(edgeId)) return zone;
  return { ...zone, gatewayEdgeIds: [...zone.gatewayEdgeIds, edgeId] };
}

export function unlinkGateway(zone: ZoneDraftZone, edgeId: string): ZoneDraftZone {
  if (!zone.gatewayEdgeIds.includes(edgeId)) return zone;
  return { ...zone, gatewayEdgeIds: zone.gatewayEdgeIds.filter((e) => e !== edgeId) };
}

/** The `POST` body (20.11): every ring closed, no derived edge lists. */
export function toCreateZoneSetRequest(draft: ZoneDraft): CreateZoneSetRequest {
  return {
    zones: {
      type: 'FeatureCollection',
      features: draft.zones.map((z) => {
        const first = z.vertices[0] as Position;
        return {
          type: 'Feature' as const,
          geometry: {
            type: 'Polygon' as const,
            coordinates: [[...z.vertices, first].map((p) => [p[0], p[1]] as [number, number])],
          },
          properties: {
            zoneId: z.zoneId,
            name: z.name,
            kind: z.kind,
            gatewayEdgeIds: [...z.gatewayEdgeIds],
          },
        };
      }),
    },
    parentZoneSetRevisionId: draft.parentZoneSetRevisionId,
  };
}

/** Structural equality, for "Unsaved zone changes" (20.17). */
export function zoneDraftEquals(a: ZoneDraft, b: ZoneDraft): boolean {
  if (a.parentZoneSetRevisionId !== b.parentZoneSetRevisionId) return false;
  if (a.zones.length !== b.zones.length) return false;
  return a.zones.every((za, i) => {
    const zb = b.zones[i] as ZoneDraftZone;
    return (
      za.zoneId === zb.zoneId &&
      za.name === zb.name &&
      za.kind === zb.kind &&
      za.vertices.length === zb.vertices.length &&
      za.vertices.every((v, k) => samePosition(v, zb.vertices[k] as Position)) &&
      za.gatewayEdgeIds.length === zb.gatewayEdgeIds.length &&
      za.gatewayEdgeIds.every((e, k) => e === zb.gatewayEdgeIds[k])
    );
  });
}
