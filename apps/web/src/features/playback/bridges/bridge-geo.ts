// Pure plane geometry for the bridge model. Positions are WGS84 `[longitude, latitude]`; the model
// works in a local east-north plane in metres around one reference point, which is accurate to well
// under a metre over a study area (the 4 km² cap). No Three.js, no MapLibre.

export type LngLat = readonly [longitude: number, latitude: number];
export type XY = readonly [x: number, y: number];

const METERS_PER_DEGREE_LAT = 111_320;
const DEG = Math.PI / 180;

export interface LocalFrame {
  readonly lng0: number;
  readonly lat0: number;
  /** Metres per degree of longitude and latitude at the reference latitude. */
  readonly kx: number;
  readonly ky: number;
}

export function localFrame(lng0: number, lat0: number): LocalFrame {
  return {
    lng0,
    lat0,
    kx: METERS_PER_DEGREE_LAT * Math.cos(lat0 * DEG),
    ky: METERS_PER_DEGREE_LAT,
  };
}

export function toXY(f: LocalFrame, p: LngLat): XY {
  return [(p[0] - f.lng0) * f.kx, (p[1] - f.lat0) * f.ky];
}

export function toLngLat(f: LocalFrame, p: XY): [number, number] {
  return [f.lng0 + p[0] / f.kx, f.lat0 + p[1] / f.ky];
}

export function dist(a: XY, b: XY): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Cumulative length at each vertex (first is 0). */
export function cumulative(line: readonly XY[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i += 1) {
    out.push((out[i - 1] as number) + dist(line[i - 1] as XY, line[i] as XY));
  }
  return out;
}

/** Point and unit tangent at arc length `s` (clamped to the line). */
export function pointAt(
  line: readonly XY[],
  cum: readonly number[],
  s: number,
): { p: [number, number]; t: [number, number] } {
  const n = line.length;
  if (n === 1) return { p: [(line[0] as XY)[0], (line[0] as XY)[1]], t: [1, 0] };
  const total = cum[n - 1] as number;
  const at = Math.min(Math.max(s, 0), total);
  let i = 0;
  while (i < n - 2 && (cum[i + 1] as number) < at) i += 1;
  const a = line[i] as XY;
  const b = line[i + 1] as XY;
  const len = (cum[i + 1] as number) - (cum[i] as number);
  const f = len > 0 ? (at - (cum[i] as number)) / len : 0;
  const tl = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const t: [number, number] = tl > 0 ? [(b[0] - a[0]) / tl, (b[1] - a[1]) / tl] : [1, 0];
  return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t };
}

/** Points every `step` metres along the line, both ends included; at most `maxPoints`. */
export function resample(line: readonly XY[], step: number, maxPoints: number): XY[] {
  const cum = cumulative(line);
  const total = cum[cum.length - 1] as number;
  if (line.length < 2 || total <= 0) return line.slice(0, 1);
  const segments = Math.max(1, Math.min(maxPoints - 1, Math.ceil(total / Math.max(step, 0.1))));
  const out: XY[] = [];
  for (let k = 0; k <= segments; k += 1) out.push(pointAt(line, cum, (total * k) / segments).p);
  return out;
}

/** Nearest point on segment ab to p: squared distance and the segment parameter in [0, 1]. */
export function projectOnSegment(p: XY, a: XY, b: XY): { d2: number; u: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const u =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const x = a[0] + u * dx - p[0];
  const y = a[1] + u * dy - p[1];
  return { d2: x * x + y * y, u };
}

/** Undirected angle between two directions in degrees, in [0, 90]. */
export function lineAngleDeg(ax: number, ay: number, bx: number, by: number): number {
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la === 0 || lb === 0) return 90;
  const cos = Math.abs((ax * bx + ay * by) / (la * lb));
  return Math.acos(Math.min(1, cos)) / DEG;
}

/** Douglas-Peucker simplification; ends are always kept. */
export function simplify(line: readonly XY[], tolerance: number): XY[] {
  if (line.length <= 2 || tolerance <= 0) return line.slice();
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length > 0) {
    const [i0, i1] = stack.pop() as [number, number];
    let best = -1;
    let bestD = t2;
    for (let i = i0 + 1; i < i1; i += 1) {
      const { d2 } = projectOnSegment(line[i] as XY, line[i0] as XY, line[i1] as XY);
      if (d2 > bestD) {
        bestD = d2;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  return line.filter((_, i) => keep[i] === 1);
}

/** Clips a polyline to an axis-aligned box (Liang-Barsky per segment); returns the inside runs. */
export function clipPolyline(
  line: readonly XY[],
  box: { minX: number; minY: number; maxX: number; maxY: number },
): XY[][] {
  const runs: XY[][] = [];
  let current: XY[] | null = null;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i] as XY;
    const b = line[i + 1] as XY;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    let t0 = 0;
    let t1 = 1;
    const edges: [number, number][] = [
      [-dx, a[0] - box.minX],
      [dx, box.maxX - a[0]],
      [-dy, a[1] - box.minY],
      [dy, box.maxY - a[1]],
    ];
    let inside = true;
    for (const [pp, q] of edges) {
      if (pp === 0) {
        if (q < 0) inside = false;
      } else {
        const r = q / pp;
        if (pp < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    if (!inside || t0 > t1) {
      current = null;
      continue;
    }
    const p0: XY = [a[0] + t0 * dx, a[1] + t0 * dy];
    const p1: XY = [a[0] + t1 * dx, a[1] + t1 * dy];
    if (current === null || t0 > 0) {
      current = [p0];
      runs.push(current);
    }
    current.push(p1);
    if (t1 < 1) current = null;
  }
  return runs.filter((r) => r.length >= 2 && (cumulative(r)[r.length - 1] as number) > 0.01);
}

/** Tile bounds in WGS84 for slippy z/x/y. */
export function tileBounds(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lng = (xx: number): number => (xx / n) * 360 - 180;
  const lat = (yy: number): number =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / n))) * 180) / Math.PI;
  return [lng(x), lat(y + 1), lng(x + 1), lat(y)];
}

/** Ray-casting point in polygon (rings in XY; holes are later rings). */
export function pointInRings(p: XY, rings: readonly (readonly XY[])[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const a = ring[i] as XY;
      const b = ring[j] as XY;
      if (
        a[1] > p[1] !== b[1] > p[1] &&
        p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
      ) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** Inserts points so no WGS84 segment is longer than about `step` metres (ends and vertices kept). */
export function densifyLngLat(
  line: readonly (readonly [number, number])[],
  step: number,
): [number, number][] {
  const out: [number, number][] = [];
  const first = line[0];
  if (first === undefined) return out;
  const f = localFrame(first[0], first[1]);
  out.push([first[0], first[1]]);
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1] as readonly [number, number];
    const b = line[i] as readonly [number, number];
    const n = Math.max(1, Math.ceil(dist(toXY(f, a), toXY(f, b)) / Math.max(step, 0.5)));
    for (let k = 1; k <= n; k += 1) {
      out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
  }
  return out;
}
