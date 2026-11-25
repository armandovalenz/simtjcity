// Focus_Ranker (Requirements 22.2, 22.13 to 22.16, 22.18, 22.20, 22.22). Ranks places worth
// looking at from three inputs only: the validated `EdgeMetrics` rows, the roads geometry
// and the vehicles at the clock time. It reads no clock and no network, computes no new
// metric, and returns the same result for any order of its inputs.
import { SERVICE_REGION_BBOX_WGS84, type BboxWgs84, type EdgeMetricItem } from '@simtj/contracts';
import {
  CLUSTER_EDGE_SNAP_METERS,
  FOCUS_LIST_SIZE,
  FOCUS_MIN_EXTENT_METERS,
  FOCUS_PADDING_METERS,
  STOPPED_CLUSTER_MIN_VEHICLES,
  STOPPED_CLUSTER_RADIUS_METERS,
  STOPPED_SPEED_MPS,
} from './constants.js';
import type { DecodedTrack } from './decoder.js';
import type { LngLat } from './height.js';
import type { VehicleState } from './interpolator.js';
import type { TrackWindow } from './track-window.js';

export type FocusKind = 'busiestEdge' | 'slowestEdge' | 'stoppedCluster';
export type EdgeMetricRow = EdgeMetricItem;

export interface RoadEdge {
  id: string;
  name: string | null;
  coords: readonly LngLat[];
}

export interface FocusTarget {
  kind: FocusKind;
  /** `edgeId`, or `cluster:<smallest vehicleId>`. */
  id: string;
  value: number;
  unit: 'percent' | 'metersPerSecond' | 'vehicles';
  extent: BboxWgs84;
  center: LngLat;
  edgeId: string | null;
  edgeName: string | null;
  edgeRelation: 'is' | 'near' | 'none';
  /** Ascending; empty for edge targets. */
  vehicleIds: readonly string[];
  scope: 'wholeRun' | 'atSimulationTime';
}

export interface FocusRanking {
  busiestEdge: FocusTarget[];
  slowestEdge: FocusTarget[];
  stoppedCluster: FocusTarget[];
}

export interface FocusParams {
  stoppedSpeedMps: number;
  clusterRadiusMeters: number;
  clusterMinVehicles: number;
  clusterEdgeSnapMeters: number;
  listSize: number;
  paddingMeters: number;
  minExtentMeters: number;
}

export const DEFAULT_FOCUS_PARAMS: FocusParams = Object.freeze({
  stoppedSpeedMps: STOPPED_SPEED_MPS,
  clusterRadiusMeters: STOPPED_CLUSTER_RADIUS_METERS,
  clusterMinVehicles: STOPPED_CLUSTER_MIN_VEHICLES,
  clusterEdgeSnapMeters: CLUSTER_EDGE_SNAP_METERS,
  listSize: FOCUS_LIST_SIZE,
  paddingMeters: FOCUS_PADDING_METERS,
  minExtentMeters: FOCUS_MIN_EXTENT_METERS,
});

const M_PER_DEG_LAT = 111_320;
/** One fixed reference latitude keeps results independent of input order (the area spans under 0.4 degrees). */
const REF_LAT = (SERVICE_REGION_BBOX_WGS84[1] + SERVICE_REGION_BBOX_WGS84[3]) / 2;
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((REF_LAT * Math.PI) / 180);

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const toX = (lon: number): number => lon * M_PER_DEG_LON;
const toY = (lat: number): number => lat * M_PER_DEG_LAT;

/** Linear `speedMps` at `t`, with the bracketing and omission rules of `interpolateAt`. */
export function interpolateSpeeds(w: TrackWindow, t: number): Map<string, number> {
  const result = new Map<string, number>();
  if (Number.isNaN(t)) return result;
  for (const track of w.tracks) {
    const speed = speedAt(track, t);
    if (speed !== undefined) result.set(track.vehicleId, speed);
  }
  return result;
}

function speedAt(track: DecodedTrack, t: number): number | undefined {
  const times = track.times;
  const n = times.length;
  let lo = 0;
  let hi = n - 1;
  let i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] as number) <= t) {
      i = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (i < 0) return undefined;
  const t0 = times[i] as number;
  const s0 = track.speedMps[i] as number;
  if (t0 === t) return s0;
  if (i >= n - 1) return undefined;
  const s1 = track.speedMps[i + 1] as number;
  const f = (t - t0) / ((times[i + 1] as number) - t0);
  const v = s0 + f * (s1 - s0);
  return Math.min(Math.max(s0, s1), Math.max(Math.min(s0, s1), v));
}

/** Box around `[lon, lat]` points, padded and grown to at least `minExtentMeters` on each axis. */
function extentOf(
  points: readonly LngLat[],
  padMeters: number,
  minExtentMeters: number,
): BboxWgs84 {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of points) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const padLon = padMeters / M_PER_DEG_LON;
  const padLat = padMeters / M_PER_DEG_LAT;
  minLon -= padLon;
  maxLon += padLon;
  minLat -= padLat;
  maxLat += padLat;
  const minLonSpan = minExtentMeters / M_PER_DEG_LON;
  const minLatSpan = minExtentMeters / M_PER_DEG_LAT;
  if (maxLon - minLon < minLonSpan) {
    const mid = (minLon + maxLon) / 2;
    minLon = mid - minLonSpan / 2;
    maxLon = mid + minLonSpan / 2;
  }
  if (maxLat - minLat < minLatSpan) {
    const mid = (minLat + maxLat) / 2;
    minLat = mid - minLatSpan / 2;
    maxLat = mid + minLatSpan / 2;
  }
  return [minLon, minLat, maxLon, maxLat];
}

function centerOf(extent: BboxWgs84): LngLat {
  return [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2];
}

/** Distance in metres from a point to a polyline, in the local plane. */
function distanceToPolyline(px: number, py: number, coords: readonly LngLat[]): number {
  let best = Infinity;
  if (coords.length === 1) {
    const [lon, lat] = coords[0] as LngLat;
    return Math.hypot(px - toX(lon), py - toY(lat));
  }
  for (let i = 0; i + 1 < coords.length; i += 1) {
    const a = coords[i] as LngLat;
    const b = coords[i + 1] as LngLat;
    const ax = toX(a[0]);
    const ay = toY(a[1]);
    const dx = toX(b[0]) - ax;
    const dy = toY(b[1]) - ay;
    const len2 = dx * dx + dy * dy;
    const u = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(px - (ax + u * dx), py - (ay + u * dy)));
  }
  return best;
}

function dedupeRoads(roads: readonly RoadEdge[]): Map<string, RoadEdge> {
  const sorted = [...roads].sort(
    (a, b) =>
      cmp(a.id, b.id) ||
      a.coords.length - b.coords.length ||
      (a.coords[0]?.[0] ?? 0) - (b.coords[0]?.[0] ?? 0) ||
      (a.coords[0]?.[1] ?? 0) - (b.coords[0]?.[1] ?? 0),
  );
  const byId = new Map<string, RoadEdge>();
  for (const r of sorted) if (!byId.has(r.id) && r.coords.length > 0) byId.set(r.id, r);
  return byId;
}

function edgeTargets(
  rows: readonly EdgeMetricRow[],
  roads: Map<string, RoadEdge>,
  p: FocusParams,
  kind: 'busiestEdge' | 'slowestEdge',
): FocusTarget[] {
  const pick = (r: EdgeMetricRow): number =>
    kind === 'busiestEdge' ? r.occupancyPercent : r.meanSpeedMps;
  const sign = kind === 'busiestEdge' ? -1 : 1; // busiest: descending, slowest: ascending
  const usable = rows.filter((r) => Number.isFinite(pick(r)) && roads.has(r.edgeId));
  usable.sort((a, b) => sign * (pick(a) - pick(b)) || cmp(a.edgeId, b.edgeId));
  const seen = new Set<string>();
  const out: FocusTarget[] = [];
  for (const row of usable) {
    if (seen.has(row.edgeId)) continue;
    seen.add(row.edgeId);
    const road = roads.get(row.edgeId) as RoadEdge;
    const extent = extentOf(road.coords, 0, p.minExtentMeters);
    out.push({
      kind,
      id: row.edgeId,
      value: pick(row),
      unit: kind === 'busiestEdge' ? 'percent' : 'metersPerSecond',
      extent,
      center: centerOf(extent),
      edgeId: row.edgeId,
      edgeName: road.name,
      edgeRelation: 'is',
      vehicleIds: [],
      scope: 'wholeRun',
    });
    if (out.length >= p.listSize) break;
  }
  return out;
}

function stoppedClusters(
  vehicles: readonly VehicleState[],
  speeds: ReadonlyMap<string, number>,
  roads: Map<string, RoadEdge>,
  p: FocusParams,
): FocusTarget[] {
  const byId = new Map<string, VehicleState>();
  for (const v of [...vehicles].sort((a, b) => cmp(a.vehicleId, b.vehicleId))) {
    const speed = speeds.get(v.vehicleId);
    if (
      speed !== undefined &&
      speed < p.stoppedSpeedMps &&
      Number.isFinite(v.lon) &&
      Number.isFinite(v.lat) &&
      !byId.has(v.vehicleId)
    ) {
      byId.set(v.vehicleId, v);
    }
  }
  const stopped = [...byId.values()]; // ascending vehicleId
  const n = stopped.length;
  if (n < p.clusterMinVehicles) return [];
  const xs = stopped.map((v) => toX(v.lon));
  const ys = stopped.map((v) => toY(v.lat));
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    let c = i;
    while (parent[c] !== r) {
      const next = parent[c] as number;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const cell = p.clusterRadiusMeters;
  const grid = new Map<string, number[]>();
  const key = (cx: number, cy: number): string => `${String(cx)}:${String(cy)}`;
  for (let i = 0; i < n; i += 1) {
    const cx = Math.floor((xs[i] as number) / cell);
    const cy = Math.floor((ys[i] as number) / cell);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const j of grid.get(key(cx + dx, cy + dy)) ?? []) {
          if (
            Math.hypot(
              (xs[i] as number) - (xs[j] as number),
              (ys[i] as number) - (ys[j] as number),
            ) <= p.clusterRadiusMeters
          ) {
            const a = find(i);
            const b = find(j);
            if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
          }
        }
      }
    }
    const k = key(cx, cy);
    const bucket = grid.get(k);
    if (bucket === undefined) grid.set(k, [i]);
    else bucket.push(i);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const r = find(i);
    const g = groups.get(r);
    if (g === undefined) groups.set(r, [i]);
    else g.push(i);
  }
  const targets: FocusTarget[] = [];
  for (const members of groups.values()) {
    if (members.length < p.clusterMinVehicles) continue;
    const ids = members.map((i) => (stopped[i] as VehicleState).vehicleId); // ascending
    const points = members.map((i): LngLat => [
      (stopped[i] as VehicleState).lon,
      (stopped[i] as VehicleState).lat,
    ]);
    const extent = extentOf(points, p.paddingMeters, p.minExtentMeters);
    const center = centerOf(extent);
    let best: { road: RoadEdge; d: number } | null = null;
    for (const road of roads.values()) {
      const d = distanceToPolyline(toX(center[0]), toY(center[1]), road.coords);
      // `roads` iterates in ascending id order, so a tie keeps the lower edgeId.
      if (best === null || d < best.d) best = { road, d };
    }
    const near = best !== null && best.d <= p.clusterEdgeSnapMeters ? best.road : null;
    targets.push({
      kind: 'stoppedCluster',
      id: `cluster:${ids[0] as string}`,
      value: ids.length,
      unit: 'vehicles',
      extent,
      center,
      edgeId: near?.id ?? null,
      edgeName: near?.name ?? null,
      edgeRelation: near === null ? 'none' : 'near',
      vehicleIds: ids,
      scope: 'atSimulationTime',
    });
  }
  targets.sort((a, b) => b.value - a.value || cmp(a.id, b.id));
  return targets.slice(0, p.listSize);
}

export function rankFocusTargets(i: {
  edgeMetrics: readonly EdgeMetricRow[] | null;
  roads: readonly RoadEdge[];
  vehicles: readonly VehicleState[];
  speeds: ReadonlyMap<string, number>;
  params?: FocusParams;
}): FocusRanking {
  const p = i.params ?? DEFAULT_FOCUS_PARAMS;
  const roads = dedupeRoads(i.roads);
  const rows = i.edgeMetrics ?? [];
  return {
    busiestEdge: edgeTargets(rows, roads, p, 'busiestEdge'),
    slowestEdge: edgeTargets(rows, roads, p, 'slowestEdge'),
    stoppedCluster: stoppedClusters(i.vehicles, i.speeds, roads, p),
  };
}

/** The nearest point within `radiusPx` of `click`, ties by ascending `id`; otherwise `null`. */
export function nearestByScreen(
  points: readonly { id: string; x: number; y: number }[],
  click: { x: number; y: number },
  radiusPx: number,
): string | null {
  let best: { id: string; d: number } | null = null;
  for (const pt of points) {
    const d = Math.hypot(pt.x - click.x, pt.y - click.y);
    if (!(d <= radiusPx)) continue;
    if (best === null || d < best.d || (d === best.d && pt.id < best.id)) best = { id: pt.id, d };
  }
  return best === null ? null : best.id;
}

/** First stopped cluster, else the first slowest edge, else the first busiest edge, else `null` (22.18). */
export function pickBusiestArea(r: FocusRanking): FocusTarget | null {
  return r.stoppedCluster[0] ?? r.slowestEdge[0] ?? r.busiestEdge[0] ?? null;
}

export type FocusReasonKey =
  'focus.reason.cluster' | 'focus.reason.slowest' | 'focus.reason.busiest';

/** The catalog key of the reason line (22.20). */
export function reasonKey(t: Pick<FocusTarget, 'kind'>): FocusReasonKey {
  return t.kind === 'stoppedCluster'
    ? 'focus.reason.cluster'
    : t.kind === 'slowestEdge'
      ? 'focus.reason.slowest'
      : 'focus.reason.busiest';
}
