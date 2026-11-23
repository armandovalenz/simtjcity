// Zone_Draft (Requirement 20). Pure: no DOM, no network, no randomness except the injected
// `random`. A draft keeps each polygon as an open ring of vertices; the ring is closed only when the
// request is built (design "Zones").
import type { CreateZoneSetRequest, Position, ZoneKind, ZoneSet } from '@simtj/contracts';

export const MIN_VERTICES = 3;

export interface ZoneDraftZone {
  readonly zoneId: string;
  readonly name: string;
  readonly kind: ZoneKind;
  /** Open ring: the closing position is not repeated. */
  readonly vertices: readonly Position[];
  readonly gatewayEdgeIds: readonly string[];
}

export interface ZoneDraft {
  readonly parentZoneSetRevisionId: string | null;
  readonly zones: readonly ZoneDraftZone[];
}

export type VertexOp =
  | { readonly kind: 'add'; readonly after: number; readonly at: Position }
  | { readonly kind: 'remove'; readonly index: number }
  | { readonly kind: 'move'; readonly index: number; readonly to: Position }
  | { readonly kind: 'up' | 'down'; readonly index: number };

export type VertexOpResult =
  | { readonly ok: true; readonly zone: ZoneDraftZone }
  | { readonly ok: false; readonly reason: 'MIN_VERTICES' | 'OUT_OF_RANGE' };

export const EMPTY_ZONE_DRAFT: ZoneDraft = Object.freeze({
  parentZoneSetRevisionId: null,
  zones: [],
});

function openRing(ring: readonly Position[]): Position[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed =
    ring.length > 1 &&
    first !== undefined &&
    last !== undefined &&
    first[0] === last[0] &&
    first[1] === last[1];
  return (closed ? ring.slice(0, -1) : ring).map((p): Position => [p[0], p[1]]);
}

/** The draft that edits `zs`; an empty draft without a parent when there is none (20.3). */
export function zoneDraftFromZoneSet(zs: ZoneSet | null, revisionId: string | null): ZoneDraft {
  if (zs === null) return { parentZoneSetRevisionId: revisionId, zones: [] };
  return {
    parentZoneSetRevisionId: revisionId ?? zs.zoneSetRevisionId,
    zones: zs.features.map((feature) => ({
      zoneId: feature.properties.zoneId,
      name: feature.properties.name,
      kind: feature.properties.kind,
      vertices: openRing(feature.geometry.coordinates[0] ?? []),
      gatewayEdgeIds: [...feature.properties.gatewayEdgeIds],
    })),
  };
}

const samePosition = (a: Position, b: Position): boolean => a[0] === b[0] && a[1] === b[1];

export function distinctVertexCount(vertices: readonly Position[]): number {
  const out: Position[] = [];
  for (const v of vertices) if (!out.some((o) => samePosition(o, v))) out.push(v);
  return out.length;
}

function validPosition(p: Position): boolean {
  return (
    Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
  );
}

/** Adds, removes, moves or reorders one vertex. A polygon never drops below 3 distinct vertices (20.7). */
export function applyVertexOp(z: ZoneDraftZone, op: VertexOp): VertexOpResult {
  const n = z.vertices.length;
  const inRange = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < n;
  const withVertices = (vertices: readonly Position[]): VertexOpResult => ({
    ok: true,
    zone: { ...z, vertices },
  });
  switch (op.kind) {
    case 'add': {
      if (!inRange(op.after) || !validPosition(op.at)) return { ok: false, reason: 'OUT_OF_RANGE' };
      const next = [...z.vertices];
      next.splice(op.after + 1, 0, [op.at[0], op.at[1]]);
      return withVertices(next);
    }
    case 'remove': {
      if (!inRange(op.index)) return { ok: false, reason: 'OUT_OF_RANGE' };
      const next = z.vertices.filter((_, i) => i !== op.index);
      if (next.length < MIN_VERTICES || distinctVertexCount(next) < MIN_VERTICES) {
        return { ok: false, reason: 'MIN_VERTICES' };
      }
      return withVertices(next);
    }
    case 'move': {
      if (!inRange(op.index) || !validPosition(op.to)) return { ok: false, reason: 'OUT_OF_RANGE' };
      const next = z.vertices.map((v, i): Position => (i === op.index ? [op.to[0], op.to[1]] : v));
      return withVertices(next);
    }
    case 'up':
    case 'down': {
      const other = op.kind === 'up' ? op.index - 1 : op.index + 1;
      if (!inRange(op.index) || !inRange(other)) return { ok: false, reason: 'OUT_OF_RANGE' };
      const next = [...z.vertices];
      const a = next[op.index] as Position;
      next[op.index] = next[other] as Position;
      next[other] = a;
      return withVertices(next);
    }
  }
}

/** Changing to an internal zone removes its gateway links (20.10). */
export function setZoneKind(
  z: ZoneDraftZone,
  kind: ZoneKind,
): { zone: ZoneDraftZone; gatewaysCleared: boolean } {
  if (kind === 'INTERNAL') {
    return {
      zone: { ...z, kind, gatewayEdgeIds: [] },
      gatewaysCleared: z.gatewayEdgeIds.length > 0,
    };
  }
  return { zone: { ...z, kind }, gatewaysCleared: false };
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ID_SUFFIX_LENGTH = 8;
const MAX_DRAWS = 64;

/** `zone-` plus 8 characters of `[a-z0-9]`, redrawn on collision; never an ID in `taken` (20.8). */
export function newZoneId(taken: ReadonlySet<string>, random: () => number): string {
  for (let draw = 0; draw < MAX_DRAWS; draw += 1) {
    let suffix = '';
    for (let i = 0; i < ID_SUFFIX_LENGTH; i += 1) {
      const raw = Math.floor(random() * ID_ALPHABET.length);
      suffix += ID_ALPHABET.charAt(Math.min(ID_ALPHABET.length - 1, Math.max(0, raw || 0)));
    }
    const id = `zone-${suffix}`;
    if (!taken.has(id)) return id;
  }
  // A random source that only produces taken IDs: fall back to a counter, which is always fresh.
  for (let n = taken.size + 1; ; n += 1) {
    const id = `zone-n${String(n)}`;
    if (!taken.has(id)) return id;
  }
}

/** Closes each ring and drops the UI-only structure (20.11). */
export function toCreateZoneSetRequest(d: ZoneDraft): CreateZoneSetRequest {
  return {
    zones: {
      type: 'FeatureCollection',
      features: d.zones.map((zone) => {
        const ring = zone.vertices.map((v): Position => [v[0], v[1]]);
        const first = ring[0];
        if (first !== undefined) ring.push([first[0], first[1]]);
        return {
          type: 'Feature' as const,
          geometry: { type: 'Polygon' as const, coordinates: [ring] },
          properties: {
            zoneId: zone.zoneId,
            name: zone.name,
            kind: zone.kind,
            gatewayEdgeIds: [...zone.gatewayEdgeIds],
          },
        };
      }),
    },
    parentZoneSetRevisionId: d.parentZoneSetRevisionId,
  };
}

/** Structural equality, used for "Unsaved zone changes" (20.17). */
export function zoneDraftEquals(a: ZoneDraft, b: ZoneDraft): boolean {
  if (a.parentZoneSetRevisionId !== b.parentZoneSetRevisionId) return false;
  if (a.zones.length !== b.zones.length) return false;
  return a.zones.every((za, i) => {
    const zb = b.zones[i];
    return (
      zb !== undefined &&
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
