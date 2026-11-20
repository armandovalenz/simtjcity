// Lane_Surface_Builder (Requirements 1.1 to 1.5, 1.7, 1.8). Lane, connection and junction
// polygons are built in meters on the ground, so the width is exact at every zoom (A-06).
import { MITRE_LIMIT_FACTOR, NON_MOTOR_CLASSES } from './constants.js';
import type { NetworkConnection, NetworkJunction, NetworkLane } from './geometry-types.js';
import { localFrame, toLngLat, toLocal, type Pos } from './local-meters.js';

export type SurfaceKind = 'lane' | 'junction' | 'connection';

export interface LaneSurface {
  readonly featureId: string;
  readonly kind: SurfaceKind;
  readonly sourceId: string;
  readonly motor: boolean;
  /** Closed ring, WGS84 `[longitude, latitude]`. */
  readonly ring: readonly Pos[];
}

type XY = readonly [number, number];

/** True when `allow` holds at least one class outside the fixed non-motor set (Requirement 1.5). */
export function isMotorLane(allow: readonly string[]): boolean {
  return allow.some((c) => !NON_MOTOR_CLASSES.has(c));
}

function dedupe(points: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last === undefined || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-9) out.push(p);
  }
  return out;
}

/** Offset in local meters. Positive `distance` is the left of the travel direction. */
function offsetLocal(points: readonly XY[], distance: number): XY[] {
  const pts = dedupe(points);
  if (pts.length < 2) return [...pts];
  const normals: XY[] = [];
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i] as XY;
    const b = pts[i + 1] as XY;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    normals.push([-(b[1] - a[1]) / len, (b[0] - a[0]) / len]);
  }
  const out: XY[] = [];
  const first = pts[0] as XY;
  const firstNormal = normals[0] as XY;
  out.push([first[0] + firstNormal[0] * distance, first[1] + firstNormal[1] * distance]);
  for (let i = 1; i + 1 < pts.length; i += 1) {
    const p = pts[i] as XY;
    const n1 = normals[i - 1] as XY;
    const n2 = normals[i] as XY;
    const sx = n1[0] + n2[0];
    const sy = n1[1] + n2[1];
    const sl = Math.hypot(sx, sy);
    const cos = sl === 0 ? 0 : (sx / sl) * n1[0] + (sy / sl) * n1[1];
    // Mitre length is distance / cos(half turn); beyond the limit the join is bevelled.
    if (sl === 0 || cos < 1 / MITRE_LIMIT_FACTOR) {
      out.push([p[0] + n1[0] * distance, p[1] + n1[1] * distance]);
      out.push([p[0] + n2[0] * distance, p[1] + n2[1] * distance]);
    } else {
      const m = distance / cos;
      out.push([p[0] + (sx / sl) * m, p[1] + (sy / sl) * m]);
    }
  }
  const last = pts[pts.length - 1] as XY;
  const lastNormal = normals[normals.length - 1] as XY;
  out.push([last[0] + lastNormal[0] * distance, last[1] + lastNormal[1] * distance]);
  return out;
}

/**
 * Offsets a WGS84 polyline sideways by `distanceMeters` (positive left of travel, negative right)
 * with a bounded mitre. The offset is computed in meters in the frame of the first vertex.
 */
export function offsetPolyline(line: readonly Pos[], distanceMeters: number): Pos[] {
  const first = line[0];
  if (first === undefined) return [];
  const f = localFrame(first[0], first[1]);
  return offsetLocal(
    line.map((p) => toLocal(f, p)),
    distanceMeters,
  ).map((xy) => toLngLat(f, xy));
}

function ringOf(line: readonly Pos[], widthMeters: number): Pos[] {
  const first = line[0];
  if (first === undefined) return [];
  const f = localFrame(first[0], first[1]);
  const local = line.map((p) => toLocal(f, p));
  const left = offsetLocal(local, widthMeters / 2);
  const right = offsetLocal(local, -widthMeters / 2).reverse();
  const ring = [...left, ...right].map((xy) => toLngLat(f, xy));
  const start = ring[0] as Pos;
  ring.push([start[0], start[1]]);
  return ring;
}

export function laneSurface(lane: NetworkLane): LaneSurface {
  return {
    featureId: lane.laneId,
    kind: 'lane',
    sourceId: lane.laneId,
    motor: isMotorLane(lane.allow),
    ring: ringOf(lane.shape.coordinates, lane.widthMeters),
  };
}

/** A connection takes the width of its `fromLane`, so the road looks continuous (1.3). */
export function connectionSurface(c: NetworkConnection, fromLane: NetworkLane): LaneSurface {
  return {
    featureId: c.id,
    kind: 'connection',
    sourceId: c.id,
    motor: isMotorLane(fromLane.allow),
    ring: ringOf(c.shape.coordinates, fromLane.widthMeters),
  };
}

/** `null` when the junction shape is null (1.4): no junction surface, connections only. */
export function junctionSurface(j: NetworkJunction): LaneSurface | null {
  const ring = j.shape?.coordinates[0];
  if (ring === undefined) return null;
  return {
    featureId: j.junctionId,
    kind: 'junction',
    sourceId: j.junctionId,
    motor: true,
    ring: ring.map((p): Pos => [p[0], p[1]]),
  };
}
