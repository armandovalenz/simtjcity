// Edge matching and the bridge height field (pure). Our network edges (roads.geojson) carry no
// bridge or layer tag, so an edge is matched to a bridge chain geometrically: sample the edge every
// few metres and keep the samples that lie within a few metres of a chain with a similar bearing.
// A SUMO edge often spans the bridge and its approaches, so a match is per sample (partial overlap):
// the matched samples follow the chain's height profile and the rest stay on the ground.
import type { BridgeChain } from './bridge-chains';
import {
  cumulative,
  lineAngleDeg,
  pointAt,
  projectOnSegment,
  resample,
  toXY,
  type LngLat,
  type LocalFrame,
  type XY,
} from './bridge-geo';
import { profileHeight, type Profile } from './bridge-profile';

export const LANE_WIDTH_METERS = 3.2;
export const EDGE_SAMPLE_METERS = 4;
const MAX_EDGE_SAMPLES = 300;
/** Bearing difference (undirected) above which an edge is crossing the chain, not running on it. */
export const MATCH_MAX_ANGLE_DEG = 25;
/** Lateral slack beyond the chain's half width (SUMO offsets two-way edges to their side). */
export const MATCH_SLACK_METERS = 2;
/** A matched run shorter than this is noise (a shallow crossing), not a road on the deck. */
export const MIN_MATCH_RUN_METERS = 8;

/** Road width when no network edge matched, by OpenMapTiles class (one carriageway, metres). */
const CLASS_ROAD_WIDTH: Readonly<Record<string, number>> = {
  motorway: 10.5,
  trunk: 9.6,
  primary: 8,
  secondary: 7,
  tertiary: 6.5,
  minor: 6,
  service: 4,
  busway: 4,
};

/** Road width of a chain from its class; a two-way chain carries both directions. */
export function classRoadWidth(chain: Pick<BridgeChain, 'cls' | 'oneway'>): number {
  const w = CLASS_ROAD_WIDTH[chain.cls] ?? 6;
  return chain.oneway ? w : Math.max(w, 6.4);
}

export interface MatchEdge {
  readonly id: string;
  readonly coords: readonly LngLat[];
  readonly laneCount: number | null | undefined;
}

export interface EdgeLift {
  readonly edgeId: string;
  readonly laneCount: number;
  /** Densified edge samples in the model plane and their arc length along the edge. */
  readonly xy: readonly XY[];
  readonly cum: readonly number[];
  /** Per sample: the matched chain index (-1 on the ground) and the arc length along that chain. */
  readonly chain: Int32Array;
  readonly chainS: Float32Array;
  /** Bearing of the edge relative to its chain on the matched run: 1 same way, -1 against. */
  readonly sameWay: boolean;
}

export interface MatchResult {
  readonly lifts: ReadonlyMap<string, EdgeLift>;
  /** Per chain: lanes on its deck from the matched edges (0 when nothing matched). */
  readonly chainLanes: readonly number[];
}

interface ChainSegment {
  chain: number;
  i: number;
}

function buildChainGrid(chains: readonly BridgeChain[], cell: number): Map<string, ChainSegment[]> {
  const grid = new Map<string, ChainSegment[]>();
  chains.forEach((c, chain) => {
    for (let i = 0; i + 1 < c.xy.length; i += 1) {
      const a = c.xy[i] as XY;
      const b = c.xy[i + 1] as XY;
      for (
        let ix = Math.floor(Math.min(a[0], b[0]) / cell);
        ix <= Math.floor(Math.max(a[0], b[0]) / cell);
        ix += 1
      ) {
        for (
          let iy = Math.floor(Math.min(a[1], b[1]) / cell);
          iy <= Math.floor(Math.max(a[1], b[1]) / cell);
          iy += 1
        ) {
          const k = `${String(ix)},${String(iy)}`;
          const list = grid.get(k);
          if (list === undefined) grid.set(k, [{ chain, i }]);
          else list.push({ chain, i });
        }
      }
    }
  });
  return grid;
}

/**
 * Pure. Matches edges to chains. A sample matches the nearest chain segment within the chain's half
 * width plus 2 m whose bearing is within 25 degrees (either way). Matched runs under 8 m are
 * dropped. Only edges with a surviving run are returned.
 */
export function matchEdges(
  edges: readonly MatchEdge[],
  chains: readonly BridgeChain[],
  frame: LocalFrame,
): MatchResult {
  const cell = 24;
  const grid = buildChainGrid(chains, cell);
  const tolerance = chains.map((c) => classRoadWidth(c) / 2 + MATCH_SLACK_METERS);
  const maxTol = Math.max(0, ...tolerance);
  const lifts = new Map<string, EdgeLift>();
  const sameLanes = chains.map(() => 0);
  const oppositeLanes = chains.map(() => 0);
  if (chains.length === 0) return { lifts, chainLanes: [] };
  for (const edge of edges) {
    if (edge.coords.length < 2) continue;
    const raw = edge.coords.map((p) => toXY(frame, p));
    const xy = resample(raw, EDGE_SAMPLE_METERS, MAX_EDGE_SAMPLES);
    if (xy.length < 2) continue;
    const cum = cumulative(xy);
    const chainOf = new Int32Array(xy.length).fill(-1);
    const chainS = new Float32Array(xy.length);
    const dirSign = new Int8Array(xy.length);
    let any = false;
    for (let k = 0; k < xy.length; k += 1) {
      const p = xy[k] as XY;
      const a = xy[Math.max(0, k - 1)] as XY;
      const b = xy[Math.min(xy.length - 1, k + 1)] as XY;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      let best = -1;
      let bestD = Infinity;
      let bestS = 0;
      let bestSign = 0;
      for (
        let ix = Math.floor((p[0] - maxTol) / cell);
        ix <= Math.floor((p[0] + maxTol) / cell);
        ix += 1
      ) {
        for (
          let iy = Math.floor((p[1] - maxTol) / cell);
          iy <= Math.floor((p[1] + maxTol) / cell);
          iy += 1
        ) {
          for (const seg of grid.get(`${String(ix)},${String(iy)}`) ?? []) {
            const c = chains[seg.chain] as BridgeChain;
            const s0 = c.xy[seg.i] as XY;
            const s1 = c.xy[seg.i + 1] as XY;
            const { d2, u } = projectOnSegment(p, s0, s1);
            const d = Math.sqrt(d2);
            if (d > (tolerance[seg.chain] as number) || d >= bestD) continue;
            const cx = s1[0] - s0[0];
            const cy = s1[1] - s0[1];
            if (lineAngleDeg(ex, ey, cx, cy) > MATCH_MAX_ANGLE_DEG) continue;
            best = seg.chain;
            bestD = d;
            const c0 = c.cum[seg.i] as number;
            bestS = c0 + u * ((c.cum[seg.i + 1] as number) - c0);
            bestSign = ex * cx + ey * cy >= 0 ? 1 : -1;
          }
        }
      }
      if (best >= 0) {
        chainOf[k] = best;
        chainS[k] = bestS;
        dirSign[k] = bestSign;
        any = true;
      }
    }
    if (!any) continue;
    // Drop short runs (and runs that hop between chains count per chain).
    let survived = false;
    let k = 0;
    let same = 0;
    while (k < xy.length) {
      const c = chainOf[k] as number;
      if (c < 0) {
        k += 1;
        continue;
      }
      let j = k;
      while (j + 1 < xy.length && chainOf[j + 1] === c) j += 1;
      const runLength = (cum[j] as number) - (cum[k] as number);
      const chainLength = (chains[c] as BridgeChain).length;
      if (runLength < Math.min(MIN_MATCH_RUN_METERS, chainLength * 0.5)) {
        for (let q = k; q <= j; q += 1) chainOf[q] = -1;
      } else {
        survived = true;
        for (let q = k; q <= j; q += 1) same += dirSign[q] as number;
        const lanes = Math.max(1, Math.round(edge.laneCount ?? 1));
        if (runLength >= Math.min(chainLength * 0.3, 30)) {
          if ((dirSign[k] as number) >= 0) sameLanes[c] = Math.max(sameLanes[c] as number, lanes);
          else oppositeLanes[c] = Math.max(oppositeLanes[c] as number, lanes);
        }
      }
      k = j + 1;
    }
    if (!survived) continue;
    lifts.set(edge.id, {
      edgeId: edge.id,
      laneCount: Math.max(1, Math.round(edge.laneCount ?? 1)),
      xy,
      cum,
      chain: chainOf,
      chainS,
      sameWay: same >= 0,
    });
  }
  return {
    lifts,
    chainLanes: chains.map((_, i) => (sameLanes[i] as number) + (oppositeLanes[i] as number)),
  };
}

/** Ground height under a chain point: the straight line between the terrain at its two ends. */
export type ChainBaseline = (chain: number, s: number) => number;

/** Deck height at edge sample `k` on chain `c`: the chain's baseline plus its profile. */
function sampleHeight(
  lift: EdgeLift,
  k: number,
  c: number,
  profiles: readonly Profile[],
  baseline: ChainBaseline,
): number {
  const s = lift.chainS[k] as number;
  return baseline(c, s) + profileHeight(profiles[c] as Profile, s);
}

/**
 * Pure. Height of an edge sample run: the chain's baseline plus its profile, or `null` on the ground.
 * Called per vehicle per frame through `zAt`: a binary search and no allocation.
 */
export function liftOnEdge(
  lift: EdgeLift,
  along: number,
  profiles: readonly Profile[],
  baseline: ChainBaseline,
): number | null {
  const n = lift.xy.length;
  const total = lift.cum[n - 1] as number;
  const at = Math.min(Math.max(along, 0), total);
  // Binary search for the sample interval.
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((lift.cum[mid] as number) <= at) lo = mid;
    else hi = mid;
  }
  const i = lo;
  const j = Math.min(n - 1, i + 1);
  const span = (lift.cum[j] as number) - (lift.cum[i] as number);
  const f = span > 0 ? (at - (lift.cum[i] as number)) / span : 0;
  const ci = lift.chain[i] as number;
  const cj = lift.chain[j] as number;
  if (ci < 0 && cj < 0) return null;
  // At the edge of a matched run, blend toward the ground (null side counts as 0 above its baseline).
  if (ci >= 0 && cj >= 0) {
    const hi = sampleHeight(lift, i, ci, profiles, baseline);
    return hi + (sampleHeight(lift, j, cj, profiles, baseline) - hi) * f;
  }
  const c = ci >= 0 ? ci : cj;
  const k = ci >= 0 ? i : j;
  const ground = baseline(c, lift.chainS[k] as number);
  const h = sampleHeight(lift, k, c, profiles, baseline);
  return ci >= 0 ? h + (ground - h) * f : ground + (h - ground) * f;
}

export interface BridgeHeightField {
  /** Increments whenever heights change (new chains, new ground). */
  readonly version: number;
  /** Edges that carry a lift, for hiding their ground drawing. */
  readonly edgeIds: ReadonlySet<string>;
  /**
   * Height of the road `along` metres down `edgeId`, or `ground` when the edge is not on a bridge
   * there. Never below `ground`.
   */
  zOnEdge(edgeId: string, along: number, ground: number): number;
  /**
   * Height at a vehicle position: the lifted edge it drives on (nearest within its half width plus
   * 1 m, bearing within 40 degrees), or `ground`. No allocation per call.
   */
  zAt(lngLat: LngLat, headingDeg: number, ground: number): number;
}

export const EMPTY_FIELD: BridgeHeightField = {
  version: 0,
  edgeIds: new Set(),
  zOnEdge: (_e, _a, ground) => ground,
  zAt: (_p, _h, ground) => ground,
};

const VEHICLE_MAX_ANGLE_DEG = 40;

/** Pure. The height field consumers read: edges by id, and vehicles by position and heading. */
export function createHeightField(
  lifts: ReadonlyMap<string, EdgeLift>,
  profiles: readonly Profile[],
  baseline: ChainBaseline,
  frame: LocalFrame,
  version: number,
): BridgeHeightField {
  const cell = 16;
  const list = [...lifts.values()];
  const grid = new Map<number, number[]>();
  // Segment records: [liftIndex, sampleIndex] packed into one array.
  const records: number[] = [];
  const key = (ix: number, iy: number): number => (ix + 32768) * 65536 + (iy + 32768);
  const halfWidth = list.map((l) => (l.laneCount * LANE_WIDTH_METERS) / 2 + 1);
  list.forEach((lift, li) => {
    const pad = halfWidth[li] as number;
    for (let k = 0; k + 1 < lift.xy.length; k += 1) {
      if ((lift.chain[k] as number) < 0 && (lift.chain[k + 1] as number) < 0) continue;
      const a = lift.xy[k] as XY;
      const b = lift.xy[k + 1] as XY;
      const r = records.length;
      records.push(li, k);
      const x0 = Math.floor((Math.min(a[0], b[0]) - pad) / cell);
      const x1 = Math.floor((Math.max(a[0], b[0]) + pad) / cell);
      const y0 = Math.floor((Math.min(a[1], b[1]) - pad) / cell);
      const y1 = Math.floor((Math.max(a[1], b[1]) + pad) / cell);
      for (let ix = x0; ix <= x1; ix += 1) {
        for (let iy = y0; iy <= y1; iy += 1) {
          const id = key(ix, iy);
          const cellList = grid.get(id);
          if (cellList === undefined) grid.set(id, [r]);
          else cellList.push(r);
        }
      }
    }
  });
  const DEG = Math.PI / 180;
  return {
    version,
    edgeIds: new Set(lifts.keys()),
    zOnEdge(edgeId, along, ground) {
      const lift = lifts.get(edgeId);
      if (lift === undefined) return ground;
      const z = liftOnEdge(lift, along, profiles, baseline);
      return z === null ? ground : Math.max(ground, z);
    },
    zAt(lngLat, headingDeg, ground) {
      if (records.length === 0) return ground;
      const x = (lngLat[0] - frame.lng0) * frame.kx;
      const y = (lngLat[1] - frame.lat0) * frame.ky;
      const hx = Math.sin(headingDeg * DEG);
      const hy = Math.cos(headingDeg * DEG);
      const cellList = grid.get(key(Math.floor(x / cell), Math.floor(y / cell)));
      if (cellList === undefined) return ground;
      let bestD = Infinity;
      let bestLift = -1;
      let bestAlong = 0;
      for (const r of cellList) {
        const li = records[r] as number;
        const k = records[r + 1] as number;
        const lift = list[li] as EdgeLift;
        const a = lift.xy[k] as XY;
        const b = lift.xy[k + 1] as XY;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        if (len2 === 0) continue;
        const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2));
        const px = a[0] + u * dx - x;
        const py = a[1] + u * dy - y;
        const d = Math.sqrt(px * px + py * py);
        if (d > (halfWidth[li] as number) || d >= bestD) continue;
        if (lineAngleDeg(hx, hy, dx, dy) > VEHICLE_MAX_ANGLE_DEG) continue;
        bestD = d;
        bestLift = li;
        bestAlong = (lift.cum[k] as number) + u * Math.sqrt(len2);
      }
      if (bestLift < 0) return ground;
      const z = liftOnEdge(list[bestLift] as EdgeLift, bestAlong, profiles, baseline);
      return z === null ? ground : Math.max(ground, z);
    },
  };
}

/** Point `along` metres down a lift's samples (model plane), for the mesh builder. */
export function liftPoint(
  lift: EdgeLift,
  along: number,
): { p: [number, number]; t: [number, number] } {
  return pointAt(lift.xy, lift.cum, along);
}
