// Road_Guard (Requirement 30). The golden rule of the replay: a vehicle is drawn only where its
// position is on a drivable road. This module is pure and renderer-free. It builds a bounded
// uniform-grid index in local metres over the drivable edge polylines and the junction areas of
// the SUMO network's roads artifact, and precomputes, once per track, which frames and which
// frame-to-frame segments are plausible. The reference geometry is OUR network artifact, never the
// licensed basemap tiles.
import { DEFAULT_LANE_WIDTH_METERS } from './congestion-flow.js';
import type { DecodedTrack } from './decoder.js';
/** Slack added to half the carriageway width: lane-shape offsets, projection and rounding. */
export const ROAD_MARGIN_METERS = 1.5;
/**
 * Fastest implied speed between two frames that is still plausible: 40 m/s = 144 km/h, 1.44 times
 * the fastest edge limit (27.78 m/s) of the Zona Río fixture. A ceiling on `speedFactor`
 * deviation, not a measurement.
 */
export const MAX_PLAUSIBLE_SPEED_MPS = 40;
/** Interior probe spacing along a segment, in metres. */
export const SEGMENT_PROBE_SPACING_METERS = 5;
/** Upper bound of interior probes per segment (odd, so the midpoint is always probed). */
export const MAX_SEGMENT_PROBES = 31;
/** A junction's drivable area is never smaller or larger than this radius. */
export const MIN_JUNCTION_RADIUS_METERS = 6;
export const MAX_JUNCTION_RADIUS_METERS = 40;
/** Edge length of one grid cell, in metres. */
export const ROAD_GRID_CELL_METERS = 32;
/** Bounds of the index (the 4 km² study-area cap yields a few thousand segments). */
export const MAX_INDEXED_SEGMENTS = 200_000;
export const MAX_GRID_CELL_ENTRIES = 4_000_000;

export type LngLatPosition = readonly [number, number];

export interface RoadGuardEdge {
  readonly id: string;
  /** WGS84 `[longitude, latitude]`. */
  readonly coordinates: readonly LngLatPosition[];
  readonly laneCount?: number;
  /** Full carriageway width in metres; wins over `laneCount` when present. */
  readonly widthMeters?: number;
  /** `false` excludes the edge (pedestrian, footway, walkingarea, crossing). Absent means drivable. */
  readonly drivable?: boolean;
  readonly fromJunctionId?: string;
  readonly toJunctionId?: string;
}

export interface RoadGuardJunction {
  readonly id: string;
  readonly coordinates: LngLatPosition;
  /** Explicit area radius. Absent: derived from how far the incident edges end from the point. */
  readonly radiusMeters?: number;
}

export interface RoadGuardInput {
  readonly edges: readonly RoadGuardEdge[];
  readonly junctions: readonly RoadGuardJunction[];
}

export interface RoadIndex {
  /** True when the point is within the tolerance of a drivable edge or inside a junction area. */
  onRoad(lng: number, lat: number): boolean;
  /** Writes local metres (x east, y north) of the index origin into `out`. */
  toLocal(lng: number, lat: number, out: Float64Array): void;
  readonly stats: {
    readonly edgeSegments: number;
    readonly junctionAreas: number;
    readonly cellEntries: number;
  };
}

/** Metres per degree of latitude and longitude at `latDeg` (WGS84 series). */
export function metersPerDegree(latDeg: number): { lat: number; lng: number } {
  const p = (latDeg * Math.PI) / 180;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    lng: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p),
  };
}

/** Half the carriageway width plus the margin: the distance from the centerline that is on-road. */
export function edgeToleranceMeters(e: Pick<RoadGuardEdge, 'laneCount' | 'widthMeters'>): number {
  const lanes =
    e.laneCount !== undefined && Number.isFinite(e.laneCount) && e.laneCount >= 1 ? e.laneCount : 1;
  const width =
    e.widthMeters !== undefined && Number.isFinite(e.widthMeters) && e.widthMeters > 0
      ? e.widthMeters
      : lanes * DEFAULT_LANE_WIDTH_METERS;
  return width / 2 + ROAD_MARGIN_METERS;
}

const isFinitePosition = (p: LngLatPosition): boolean =>
  Number.isFinite(p[0]) && Number.isFinite(p[1]);

/**
 * Builds the index. Throws `RangeError` beyond `MAX_INDEXED_SEGMENTS` or `MAX_GRID_CELL_ENTRIES`;
 * the caller treats that as a failed guard, never as an unguarded replay.
 */
export function createRoadIndex(input: RoadGuardInput): RoadIndex {
  const drivable = input.edges.filter((e) => e.drivable !== false);
  // Origin: centre of the bounding box of everything indexed.
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  const extend = (p: LngLatPosition): void => {
    if (!isFinitePosition(p)) return;
    minLng = Math.min(minLng, p[0]);
    maxLng = Math.max(maxLng, p[0]);
    minLat = Math.min(minLat, p[1]);
    maxLat = Math.max(maxLat, p[1]);
  };
  for (const e of drivable) e.coordinates.forEach(extend);
  for (const j of input.junctions) extend(j.coordinates);
  const empty = minLng > maxLng;
  const lng0 = empty ? 0 : (minLng + maxLng) / 2;
  const lat0 = empty ? 0 : (minLat + maxLat) / 2;
  const mpd = metersPerDegree(lat0);
  const toLocal = (lng: number, lat: number, out: Float64Array): void => {
    out[0] = (lng - lng0) * mpd.lng;
    out[1] = (lat - lat0) * mpd.lat;
  };

  // Segments as [ax, ay, bx, by, tol]; a junction area is a degenerate segment with its radius.
  const seg: number[] = [];
  const tmp = new Float64Array(2);
  const addSegment = (ax: number, ay: number, bx: number, by: number, tol: number): void => {
    if (seg.length / 5 >= MAX_INDEXED_SEGMENTS) {
      throw new RangeError(`road index exceeds ${String(MAX_INDEXED_SEGMENTS)} segments`);
    }
    seg.push(ax, ay, bx, by, tol);
  };

  const junctionPoint = new Map<string, [number, number]>();
  for (const j of input.junctions) {
    if (!isFinitePosition(j.coordinates)) continue;
    toLocal(j.coordinates[0], j.coordinates[1], tmp);
    junctionPoint.set(j.id, [tmp[0] as number, tmp[1] as number]);
  }
  const reach = new Map<string, number>();
  const touch = (id: string | undefined, c: LngLatPosition | undefined): void => {
    if (id === undefined || c === undefined || !isFinitePosition(c)) return;
    const jp = junctionPoint.get(id);
    if (jp === undefined) return;
    toLocal(c[0], c[1], tmp);
    const d = Math.hypot((tmp[0] as number) - jp[0], (tmp[1] as number) - jp[1]);
    reach.set(id, Math.max(reach.get(id) ?? 0, d));
  };

  let edgeSegments = 0;
  for (const e of drivable) {
    const tol = edgeToleranceMeters(e);
    touch(e.fromJunctionId, e.coordinates[0]);
    touch(e.toJunctionId, e.coordinates[e.coordinates.length - 1]);
    for (let k = 0; k + 1 < e.coordinates.length; k += 1) {
      const a = e.coordinates[k] as LngLatPosition;
      const b = e.coordinates[k + 1] as LngLatPosition;
      if (!isFinitePosition(a) || !isFinitePosition(b)) continue;
      toLocal(a[0], a[1], tmp);
      const ax = tmp[0] as number;
      const ay = tmp[1] as number;
      toLocal(b[0], b[1], tmp);
      addSegment(ax, ay, tmp[0] as number, tmp[1] as number, tol);
      edgeSegments += 1;
    }
    // A one-point edge is a point area.
    if (e.coordinates.length === 1 && isFinitePosition(e.coordinates[0] as LngLatPosition)) {
      const a = e.coordinates[0] as LngLatPosition;
      toLocal(a[0], a[1], tmp);
      addSegment(tmp[0] as number, tmp[1] as number, tmp[0] as number, tmp[1] as number, tol);
      edgeSegments += 1;
    }
  }
  // A junction counts only when a drivable edge meets it (or its radius is explicit): a junction
  // of footways alone is not a drivable area.
  let junctionAreas = 0;
  for (const j of input.junctions) {
    const jp = junctionPoint.get(j.id);
    if (jp === undefined) continue;
    let radius: number;
    if (j.radiusMeters !== undefined && Number.isFinite(j.radiusMeters) && j.radiusMeters > 0) {
      radius = j.radiusMeters;
    } else if (reach.has(j.id)) {
      radius = Math.min(
        MAX_JUNCTION_RADIUS_METERS,
        Math.max(MIN_JUNCTION_RADIUS_METERS, (reach.get(j.id) as number) + ROAD_MARGIN_METERS),
      );
    } else {
      continue;
    }
    addSegment(jp[0], jp[1], jp[0], jp[1], radius);
    junctionAreas += 1;
  }

  const count = seg.length / 5;
  // Grid over the bounding box of the segments, each inflated by its tolerance.
  let gx0 = Infinity;
  let gy0 = Infinity;
  let gx1 = -Infinity;
  let gy1 = -Infinity;
  for (let s = 0; s < count; s += 1) {
    const o = s * 5;
    const tol = seg[o + 4] as number;
    gx0 = Math.min(gx0, (seg[o] as number) - tol, (seg[o + 2] as number) - tol);
    gx1 = Math.max(gx1, (seg[o] as number) + tol, (seg[o + 2] as number) + tol);
    gy0 = Math.min(gy0, (seg[o + 1] as number) - tol, (seg[o + 3] as number) - tol);
    gy1 = Math.max(gy1, (seg[o + 1] as number) + tol, (seg[o + 3] as number) + tol);
  }
  const data = Float64Array.from(seg);
  const width = count === 0 ? 0 : Math.floor((gx1 - gx0) / ROAD_GRID_CELL_METERS) + 1;
  const cells = new Map<number, number[]>();
  let cellEntries = 0;
  for (let s = 0; s < count; s += 1) {
    const o = s * 5;
    const tol = data[o + 4] as number;
    const cxa = Math.floor(
      (Math.min(data[o] as number, data[o + 2] as number) - tol - gx0) / ROAD_GRID_CELL_METERS,
    );
    const cxb = Math.floor(
      (Math.max(data[o] as number, data[o + 2] as number) + tol - gx0) / ROAD_GRID_CELL_METERS,
    );
    const cya = Math.floor(
      (Math.min(data[o + 1] as number, data[o + 3] as number) - tol - gy0) / ROAD_GRID_CELL_METERS,
    );
    const cyb = Math.floor(
      (Math.max(data[o + 1] as number, data[o + 3] as number) + tol - gy0) / ROAD_GRID_CELL_METERS,
    );
    for (let cy = cya; cy <= cyb; cy += 1) {
      for (let cx = cxa; cx <= cxb; cx += 1) {
        cellEntries += 1;
        if (cellEntries > MAX_GRID_CELL_ENTRIES) {
          throw new RangeError(`road index exceeds ${String(MAX_GRID_CELL_ENTRIES)} cell entries`);
        }
        const key = cy * width + cx;
        const list = cells.get(key);
        if (list === undefined) cells.set(key, [s]);
        else list.push(s);
      }
    }
  }

  const local = new Float64Array(2);
  return {
    onRoad(lng, lat) {
      if (count === 0 || !Number.isFinite(lng) || !Number.isFinite(lat)) return false;
      toLocal(lng, lat, local);
      const x = local[0] as number;
      const y = local[1] as number;
      if (x < gx0 || x > gx1 || y < gy0 || y > gy1) return false;
      const cx = Math.floor((x - gx0) / ROAD_GRID_CELL_METERS);
      const cy = Math.floor((y - gy0) / ROAD_GRID_CELL_METERS);
      const list = cells.get(cy * width + cx);
      if (list === undefined) return false;
      for (const s of list) {
        const o = s * 5;
        const ax = data[o] as number;
        const ay = data[o + 1] as number;
        const dx = (data[o + 2] as number) - ax;
        const dy = (data[o + 3] as number) - ay;
        const len2 = dx * dx + dy * dy;
        let u = len2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / len2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const ex = x - (ax + u * dx);
        const ey = y - (ay + u * dy);
        const tol = data[o + 4] as number;
        if (ex * ex + ey * ey <= tol * tol) return true;
      }
      return false;
    },
    toLocal,
    stats: { edgeSegments, junctionAreas, cellEntries },
  };
}

/** Per-track validity, computed once when the track window is built (never per frame). */
export interface TrackGuard {
  /** `pointOk[i]` is 1 when frame `i` is on-road. */
  readonly pointOk: Uint8Array;
  /**
   * `segmentOk[i]` is 0 when the road guard hides the stretch between frames `i` and `i+1`: an
   * endpoint, the midpoint or an interior probe is off-road, or the implied speed exceeds
   * `MAX_PLAUSIBLE_SPEED_MPS`. A stretch longer than the track's time-gap threshold is hidden by
   * the gap rule (4.14) and is 1 here, so the two causes are never counted twice.
   */
  readonly segmentOk: Uint8Array;
}

function oddUp(n: number): number {
  return n % 2 === 1 ? n : n + 1;
}

export function computeTrackGuard(track: DecodedTrack, index: RoadIndex): TrackGuard {
  const n = track.times.length;
  const pointOk = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    pointOk[i] = index.onRoad(track.lon[i] as number, track.lat[i] as number) ? 1 : 0;
  }
  const segmentOk = new Uint8Array(Math.max(0, n - 1));
  const a = new Float64Array(2);
  const b = new Float64Array(2);
  for (let i = 0; i + 1 < n; i += 1) {
    const dt = (track.times[i + 1] as number) - (track.times[i] as number);
    if (track.maxGapSeconds !== undefined && dt > track.maxGapSeconds) {
      segmentOk[i] = 1;
      continue;
    }
    if (pointOk[i] === 0 || pointOk[i + 1] === 0) continue;
    const lon0 = track.lon[i] as number;
    const lat0 = track.lat[i] as number;
    const lon1 = track.lon[i + 1] as number;
    const lat1 = track.lat[i + 1] as number;
    index.toLocal(lon0, lat0, a);
    index.toLocal(lon1, lat1, b);
    const dist = Math.hypot(
      (b[0] as number) - (a[0] as number),
      (b[1] as number) - (a[1] as number),
    );
    if (!(dt > 0) || dist / dt > MAX_PLAUSIBLE_SPEED_MPS) continue;
    const probes = Math.min(
      MAX_SEGMENT_PROBES,
      oddUp(Math.max(1, Math.ceil(dist / SEGMENT_PROBE_SPACING_METERS) - 1)),
    );
    let ok = true;
    for (let k = 1; k <= probes && ok; k += 1) {
      const f = k / (probes + 1);
      ok = index.onRoad(lon0 + f * (lon1 - lon0), lat0 + f * (lat1 - lat0));
    }
    segmentOk[i] = ok ? 1 : 0;
  }
  return { pointOk, segmentOk };
}
