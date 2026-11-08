import { canonicalJson } from '@simtj/contracts';
import type { AxisAlignedBox, Polygon, Position } from '@simtj/contracts';
import { geodesicAreaKm2 } from './area.js';

export interface BoxExtent {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type BoxCode = 'AREA_TOO_LARGE' | 'NOT_A_BOX' | 'OUTSIDE_FIXTURE_BOUNDARY';

const BOX_RING_POSITIONS = 5;
const BOX_CORNERS = 4;
const MIN_RING_POSITIONS = 4;

function isPosition(value: unknown): value is Position {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function samePosition(a: Position, b: Position): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function rings(value: unknown): unknown[] | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as { type?: unknown; coordinates?: unknown };
  if (v.type !== 'Polygon' || !Array.isArray(v.coordinates)) return null;
  return v.coordinates as unknown[];
}

/** Exactly the glossary definition: one closed ring of 5 positions, 4 distinct corners, axis-parallel sides, positive width and height. */
export function isAxisAlignedBox(polygon: unknown): boolean {
  const all = rings(polygon);
  if (all?.length !== 1) return false;
  const ring = all[0];
  if (!Array.isArray(ring) || ring.length !== BOX_RING_POSITIONS || !ring.every(isPosition)) {
    return false;
  }
  const positions: Position[] = ring;
  const first = positions[0] as Position;
  const last = positions[BOX_RING_POSITIONS - 1] as Position;
  if (!samePosition(first, last)) return false;
  const corners = positions.slice(0, BOX_CORNERS);
  for (let i = 0; i < BOX_CORNERS; i += 1) {
    for (let j = i + 1; j < BOX_CORNERS; j += 1) {
      if (samePosition(corners[i] as Position, corners[j] as Position)) return false;
    }
  }
  for (let i = 0; i < BOX_CORNERS; i += 1) {
    const a = positions[i] as Position;
    const b = positions[i + 1] as Position;
    if ((a[0] !== b[0]) === (a[1] !== b[1])) return false; // exactly one axis changes
  }
  const lons = corners.map((p) => p[0]);
  const lats = corners.map((p) => p[1]);
  return Math.max(...lons) > Math.min(...lons) && Math.max(...lats) > Math.min(...lats);
}

export function boxExtent(box: AxisAlignedBox): BoxExtent {
  const ring = box.coordinates[0] ?? [];
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  return {
    west: Math.min(...lons),
    south: Math.min(...lats),
    east: Math.max(...lons),
    north: Math.max(...lats),
  };
}

/** Counterclockwise from the south-west corner: [[w,s],[e,s],[e,n],[w,n],[w,s]]. */
export function canonicalBox(box: AxisAlignedBox): AxisAlignedBox {
  const { west, south, east, north } = boxExtent(box);
  return {
    type: 'Polygon',
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  };
}

/** UTF-8 canonicalJson of the canonical box plus a trailing newline. */
export function canonicalBoxBytes(box: AxisAlignedBox): Uint8Array {
  return new TextEncoder().encode(`${canonicalJson(canonicalBox(box))}\n`);
}

/** True when every position of every ring is inside the extent or on its boundary. */
export function isInsideBox(polygon: Polygon, box: BoxExtent): boolean {
  return polygon.coordinates.every((ring) =>
    ring.every(
      (p) => p[0] >= box.west && p[0] <= box.east && p[1] >= box.south && p[1] <= box.north,
    ),
  );
}

type Segment = readonly [Position, Position];

function orientation(a: Position, b: Position, c: Position): number {
  const value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

function onSegment(a: Position, b: Position, p: Position): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) &&
    p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) &&
    p[1] <= Math.max(a[1], b[1])
  );
}

/** Segments share at least one point (touching counts). */
function segmentsTouch(s: Segment, t: Segment): boolean {
  const [p1, p2] = s;
  const [p3, p4] = t;
  const o1 = orientation(p1, p2, p3);
  const o2 = orientation(p1, p2, p4);
  const o3 = orientation(p3, p4, p1);
  const o4 = orientation(p3, p4, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, p3)) return true;
  if (o2 === 0 && onSegment(p1, p2, p4)) return true;
  if (o3 === 0 && onSegment(p3, p4, p1)) return true;
  if (o4 === 0 && onSegment(p3, p4, p2)) return true;
  return false;
}

/** Non-adjacent segments touch or cross. Sweep over x-extents: O(n log n + k). */
export function ringSelfIntersects(ring: readonly Position[]): boolean {
  const segmentCount = ring.length - 1;
  if (segmentCount < 2) return false;
  const first = ring[0] as Position;
  const last = ring[ring.length - 1] as Position;
  const closed = samePosition(first, last);
  const segments: Segment[] = [];
  for (let i = 0; i < segmentCount; i += 1) {
    segments.push([ring[i] as Position, ring[i + 1] as Position]);
  }
  const minX = segments.map(([a, b]) => Math.min(a[0], b[0]));
  const maxX = segments.map(([a, b]) => Math.max(a[0], b[0]));
  const order = segments.map((_, i) => i).sort((a, b) => (minX[a] as number) - (minX[b] as number));

  for (let oi = 0; oi < order.length; oi += 1) {
    const i = order[oi] as number;
    for (let oj = oi + 1; oj < order.length; oj += 1) {
      const j = order[oj] as number;
      if ((minX[j] as number) > (maxX[i] as number)) break;
      const gap = Math.abs(i - j);
      const adjacent = gap === 1 || (closed && gap === segmentCount - 1);
      if (adjacent) continue;
      if (segmentsTouch(segments[i] as Segment, segments[j] as Segment)) return true;
    }
  }
  return false;
}

function outerRing(boundary: unknown): Position[] | null {
  const all = rings(boundary);
  const ring = all?.[0];
  if (!Array.isArray(ring) || ring.length === 0 || !ring.every(isPosition)) return null;
  return ring;
}

export function validateStudyAreaBox(
  boundary: unknown,
  fixtureBoundary: AxisAlignedBox,
  maxStudyAreaKm2: number,
): { valid: boolean; areaKm2: number | null; codes: BoxCode[] } {
  const codes: BoxCode[] = [];
  const ring = outerRing(boundary);

  let areaKm2: number | null = null;
  if (ring !== null && ring.length >= MIN_RING_POSITIONS) {
    try {
      areaKm2 = geodesicAreaKm2({ type: 'Polygon', coordinates: [ring] });
    } catch {
      areaKm2 = null; // unclosed ring or latitude out of range
    }
  }
  if (areaKm2 !== null && areaKm2 > maxStudyAreaKm2) codes.push('AREA_TOO_LARGE');
  if (!isAxisAlignedBox(boundary)) codes.push('NOT_A_BOX');
  if (ring !== null) {
    const extent = boxExtent(fixtureBoundary);
    if (!isInsideBox({ type: 'Polygon', coordinates: [ring] }, extent)) {
      codes.push('OUTSIDE_FIXTURE_BOUNDARY');
    }
  }
  return { valid: codes.length === 0, areaKm2, codes };
}
