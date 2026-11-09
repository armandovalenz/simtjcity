import type { Polygon, Position } from '@simtj/contracts';
import type { BoxExtent } from '../box.js';

/**
 * Pure planar polygon operations in degree space ([longitude, latitude]).
 * Orientation tests are exact; the on-boundary test additionally accepts points within a few ulps
 * of a segment (see `boundaryTolerance`), so floating-point-computed points on a diagonal side
 * are still ON_BOUNDARY. Proper crossings are only reported when no tolerant touch exists.
 */

/** Interior-overlap threshold in square degrees (about 0.01 m²), design.md Zone_Validator. */
export const AREA_EPSILON_DEG2 = 1e-12;

export type PointLocation = 'INSIDE' | 'ON_BOUNDARY' | 'OUTSIDE';

export type Segment = readonly [Position, Position];

export interface SegmentCrossing {
  /** PROPER: interiors cross at one point. TOUCH: a shared point where one segment ends on, or overlaps, the other. */
  readonly kind: 'PROPER' | 'TOUCH';
  readonly point: Position;
  /** Parameter of `point` along the queried segment, 0 at its start and 1 at its end. */
  readonly t: number;
}

function orientation(a: Position, b: Position, c: Position): number {
  const value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

function inBoundingBox(a: Position, b: Position, p: Position): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) &&
    p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) &&
    p[1] <= Math.max(a[1], b[1])
  );
}

/**
 * Boundary tolerance, in degrees, for a query around `scale` (the largest coordinate magnitude
 * involved, floored at 1). A point computed in floating point (for example the midpoint of a
 * diagonal side) is off the exact line by a few ulps of the coordinates, so it is within about
 * `scale * Number.EPSILON` of the segment. 16 ulps leaves room for the rounding in the midpoint,
 * subtraction and product steps, and is still ~1e-12 deg (~1e-7 m) at lon -117, far below the 1e-5 deg
 * (~1 m) lattice and any real geometry, so no genuinely separate point is captured.
 */
const BOUNDARY_ULPS = 16;

function boundaryTolerance(a: Position, b: Position, p: Position): number {
  const scale = Math.max(
    1,
    Math.abs(a[0]),
    Math.abs(a[1]),
    Math.abs(b[0]),
    Math.abs(b[1]),
    Math.abs(p[0]),
    Math.abs(p[1]),
  );
  return BOUNDARY_ULPS * Number.EPSILON * scale;
}

/** Euclidean distance in degree space from p to the closed segment a-b. */
function distanceToSegment(a: Position, b: Position, p: Position): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  const u =
    lengthSquared === 0
      ? 0
      : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared));
  return Math.hypot(p[0] - (a[0] + u * dx), p[1] - (a[1] + u * dy));
}

/**
 * p lies on the closed segment a-b: exactly collinear and inside the bounding box, or within
 * `boundaryTolerance` of the segment (robust to floating-point-computed points).
 */
function onSegment(a: Position, b: Position, p: Position): boolean {
  if (orientation(a, b, p) === 0 && inBoundingBox(a, b, p)) return true;
  return distanceToSegment(a, b, p) <= boundaryTolerance(a, b, p);
}

function samePosition(a: Position, b: Position): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

type RingLocation = 'INSIDE' | 'ON_BOUNDARY' | 'OUTSIDE';

/** Winding number of `ring` around `p`, with an explicit on-boundary test first. */
function locateInRing(p: Position, ring: readonly Position[]): RingLocation {
  let winding = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const a = ring[i] as Position;
    const b = ring[i + 1] as Position;
    if (onSegment(a, b, p)) return 'ON_BOUNDARY';
    const side = orientation(a, b, p);
    if (a[1] <= p[1]) {
      if (b[1] > p[1] && side > 0) winding += 1;
    } else if (b[1] <= p[1] && side < 0) {
      winding -= 1;
    }
  }
  return winding !== 0 ? 'INSIDE' : 'OUTSIDE';
}

/**
 * Inside the outer ring and outside every hole is INSIDE; any ring boundary is ON_BOUNDARY
 * (a hole boundary belongs to the polygon boundary); everything else is OUTSIDE.
 */
export function pointInPolygon(point: Position, polygon: Polygon): PointLocation {
  const [outer, ...holes] = polygon.coordinates;
  if (outer === undefined) return 'OUTSIDE';
  const outerLocation = locateInRing(point, outer);
  if (outerLocation !== 'INSIDE') return outerLocation;
  for (const hole of holes) {
    const location = locateInRing(point, hole);
    if (location === 'ON_BOUNDARY') return 'ON_BOUNDARY';
    if (location === 'INSIDE') return 'OUTSIDE';
  }
  return 'INSIDE';
}

function parameterOn(segment: Segment, p: Position): number {
  const [a, b] = segment;
  if (samePosition(p, a)) return 0;
  if (samePosition(p, b)) return 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.abs(dx) >= Math.abs(dy) ? (p[0] - a[0]) / dx : (p[1] - a[1]) / dy;
}

/**
 * Every point where `segment` meets an edge of `ring`: proper crossings and touching points
 * (an endpoint of either segment lying on the other, including both ends of a collinear overlap).
 * Sorted by `t`, then proper before touch; duplicates (same point and kind) are removed.
 */
export function segmentCrossings(segment: Segment, ring: readonly Position[]): SegmentCrossing[] {
  const [p, q] = segment;
  const found: SegmentCrossing[] = [];
  for (let i = 0; i < ring.length - 1; i += 1) {
    const c = ring[i] as Position;
    const d = ring[i + 1] as Position;
    // Touches use the same tolerant onSegment as pointInPolygon, so the two never disagree about
    // whether an endpoint is on the boundary. A tolerant touch wins over a strict crossing.
    const touches: Position[] = [];
    if (onSegment(p, q, c)) touches.push(c);
    if (onSegment(p, q, d)) touches.push(d);
    if (onSegment(c, d, p)) touches.push(p);
    if (onSegment(c, d, q)) touches.push(q);
    if (touches.length === 0) {
      const o1 = orientation(p, q, c);
      const o2 = orientation(p, q, d);
      const o3 = orientation(c, d, p);
      const o4 = orientation(c, d, q);
      if (o1 * o2 < 0 && o3 * o4 < 0) {
        const r = [q[0] - p[0], q[1] - p[1]] as const;
        const s = [d[0] - c[0], d[1] - c[1]] as const;
        const denominator = r[0] * s[1] - r[1] * s[0];
        const t = ((c[0] - p[0]) * s[1] - (c[1] - p[1]) * s[0]) / denominator;
        found.push({ kind: 'PROPER', point: [p[0] + t * r[0], p[1] + t * r[1]], t });
      }
      continue;
    }
    for (const point of touches) {
      found.push({ kind: 'TOUCH', point, t: parameterOn(segment, point) });
    }
  }
  found.sort((x, y) => x.t - y.t || (x.kind === y.kind ? 0 : x.kind === 'PROPER' ? -1 : 1));
  return found.filter(
    (item, index) =>
      index === 0 ||
      item.kind !== (found[index - 1] as SegmentCrossing).kind ||
      !samePosition(item.point, (found[index - 1] as SegmentCrossing).point),
  );
}

type Side = 'WEST' | 'EAST' | 'SOUTH' | 'NORTH';

function insideSide(p: Position, side: Side, box: BoxExtent): boolean {
  switch (side) {
    case 'WEST':
      return p[0] >= box.west;
    case 'EAST':
      return p[0] <= box.east;
    case 'SOUTH':
      return p[1] >= box.south;
    case 'NORTH':
      return p[1] <= box.north;
  }
}

/** Intersection of segment a-b with the side line; the clipped coordinate is set exactly. */
function intersectSide(a: Position, b: Position, side: Side, box: BoxExtent): Position {
  if (side === 'WEST' || side === 'EAST') {
    const x = side === 'WEST' ? box.west : box.east;
    return [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  }
  const y = side === 'SOUTH' ? box.south : box.north;
  return [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
}

/**
 * Sutherland–Hodgman clip of one closed ring to a box (exact for a convex clip window).
 * Returns a closed ring, or an empty array when nothing remains (fewer than 3 distinct vertices).
 */
export function clipToBox(ring: readonly Position[], box: BoxExtent): Position[] {
  let output: Position[] = ring.slice(0, -1);
  for (const side of ['WEST', 'EAST', 'SOUTH', 'NORTH'] as const) {
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i += 1) {
      const current = input[i] as Position;
      const previous = input[(i + input.length - 1) % input.length] as Position;
      const currentIn = insideSide(current, side, box);
      const previousIn = insideSide(previous, side, box);
      if (currentIn) {
        if (!previousIn) output.push(intersectSide(previous, current, side, box));
        output.push(current);
      } else if (previousIn) {
        output.push(intersectSide(previous, current, side, box));
      }
    }
    if (output.length === 0) return [];
  }
  if (output.length < 3) return [];
  return [...output, output[0] as Position];
}

function ringArea(ring: readonly Position[]): number {
  let twice = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const a = ring[i] as Position;
    const b = ring[i + 1] as Position;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2;
}

/** |outer| − Σ|holes| in square degrees (planar shoelace; not a geodesic area). */
export function polygonArea(polygon: Polygon): number {
  const [outer, ...holes] = polygon.coordinates;
  if (outer === undefined) return 0;
  return holes.reduce((sum, hole) => sum - ringArea(hole), ringArea(outer));
}
