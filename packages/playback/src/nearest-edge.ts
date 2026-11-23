// Nearest road segment to a point (Requirement 27.8). Metre-correct on the scale of a study area:
// positions are projected into a local east-north plane at one reference latitude, which is
// accurate to well under a metre over the 4 km² study-area cap. A uniform grid keeps a query to the
// few cells around the point, so the card can ask for the nearest edge a few times a second.
import type { LngLat } from './height.js';
import type { RoadEdge } from './focus-targets.js';

/** Farthest an edge can be from a vehicle and still be called its road. Hypothesis: comfort check. */
export const NEAREST_EDGE_MAX_METERS = 15;
/** Grid cell size of the edge index, in metres. Hypothesis: measure with the benchmark fixture. */
export const EDGE_INDEX_CELL_METERS = 50;

const METERS_PER_DEGREE_LAT = 111_320;
const DEG_TO_RAD = Math.PI / 180;

export interface NearestEdge {
  id: string;
  name: string | null;
  distanceMeters: number;
}

export interface EdgeIndex {
  /** The nearest edge within `maxMeters` (ties by ascending id), or `null`. */
  nearest(point: LngLat, maxMeters?: number): NearestEdge | null;
  /** Number of indexed edges. */
  readonly size: number;
  /** Reference latitude of the local plane (for distance checks against the same projection). */
  readonly refLat: number;
}

interface Local {
  x: number;
  y: number;
}

function toLocal(refLat: number, p: LngLat): Local {
  return {
    x: p[0] * METERS_PER_DEGREE_LAT * Math.cos(refLat * DEG_TO_RAD),
    y: p[1] * METERS_PER_DEGREE_LAT,
  };
}

function segmentDistance(p: Local, a: Local, b: Local): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

/** Distance in metres from `point` to a polyline, in the plane of `refLat`. `Infinity` if empty. */
export function polylineDistanceMeters(
  refLat: number,
  point: LngLat,
  coords: readonly LngLat[],
): number {
  const p = toLocal(refLat, point);
  let best = Infinity;
  if (coords.length === 1) {
    const a = toLocal(refLat, coords[0] as LngLat);
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  for (let i = 0; i + 1 < coords.length; i += 1) {
    const d = segmentDistance(
      p,
      toLocal(refLat, coords[i] as LngLat),
      toLocal(refLat, coords[i + 1] as LngLat),
    );
    if (d < best) best = d;
  }
  return best;
}

interface Segment {
  edge: number;
  a: Local;
  b: Local;
}

const finite = (p: LngLat): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]);

export function createEdgeIndex(
  roads: readonly RoadEdge[],
  cellMeters: number = EDGE_INDEX_CELL_METERS,
): EdgeIndex {
  const usable = roads.filter((r) => r.coords.length > 0 && r.coords.every(finite));
  let latSum = 0;
  let latCount = 0;
  for (const r of usable) {
    for (const c of r.coords) {
      latSum += c[1];
      latCount += 1;
    }
  }
  const refLat = latCount === 0 ? 0 : latSum / latCount;
  const cell = Math.max(1, cellMeters);
  const cells = new Map<string, Segment[]>();
  const key = (cx: number, cy: number): string => `${String(cx)},${String(cy)}`;
  usable.forEach((road, edge) => {
    const pts = road.coords.map((c) => toLocal(refLat, c));
    const pairs: [Local, Local][] =
      pts.length === 1
        ? [[pts[0] as Local, pts[0] as Local]]
        : pts.slice(0, -1).map((a, i) => [a, pts[i + 1] as Local]);
    for (const [a, b] of pairs) {
      const x0 = Math.floor(Math.min(a.x, b.x) / cell);
      const x1 = Math.floor(Math.max(a.x, b.x) / cell);
      const y0 = Math.floor(Math.min(a.y, b.y) / cell);
      const y1 = Math.floor(Math.max(a.y, b.y) / cell);
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          const k = key(cx, cy);
          const list = cells.get(k);
          const seg = { edge, a, b };
          if (list === undefined) cells.set(k, [seg]);
          else list.push(seg);
        }
      }
    }
  });
  return {
    size: usable.length,
    refLat,
    nearest(point, maxMeters = NEAREST_EDGE_MAX_METERS) {
      if (!finite(point) || !(maxMeters >= 0) || usable.length === 0) return null;
      const p = toLocal(refLat, point);
      // Cells whose square can hold a segment within `maxMeters` of the point.
      const reach = Math.min(maxMeters, 1e6);
      const x0 = Math.floor((p.x - reach) / cell);
      const x1 = Math.floor((p.x + reach) / cell);
      const y0 = Math.floor((p.y - reach) / cell);
      const y1 = Math.floor((p.y + reach) / cell);
      // A huge radius would visit millions of empty cells: scan every segment once instead.
      const scanAll = (x1 - x0 + 1) * (y1 - y0 + 1) > cells.size * 4 + 64;
      const lists: Iterable<Segment[]> = scanAll ? cells.values() : cellLists(x0, x1, y0, y1);
      let best: { edge: number; d: number } | null = null;
      for (const list of lists) {
        for (const s of list) {
          const d = segmentDistance(p, s.a, s.b);
          if (!(d <= maxMeters)) continue;
          const road = usable[s.edge] as RoadEdge;
          if (
            best === null ||
            d < best.d ||
            (d === best.d && road.id < (usable[best.edge] as RoadEdge).id)
          ) {
            best = { edge: s.edge, d };
          }
        }
      }
      if (best === null) return null;
      const road = usable[best.edge] as RoadEdge;
      return { id: road.id, name: road.name, distanceMeters: best.d };
    },
  };

  function* cellLists(x0: number, x1: number, y0: number, y1: number): Generator<Segment[]> {
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        const list = cells.get(key(cx, cy));
        if (list !== undefined) yield list;
      }
    }
  }
}
