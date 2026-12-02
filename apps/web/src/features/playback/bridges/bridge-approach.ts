// Interchange stacking (pure). Flyovers stack by OSM `layer` (each level one deck height higher).
// Where a flyover slip road (a bridge with `ramp = 1`) lands, OSM usually continues it as a ground
// ramp, so the bridge would have to drop to the ground on its own span. Instead, a ground slip road
// (`ramp = 1`, not a bridge) that continues a bridge ramp's end, or that merges into a bridge's span,
// becomes an approach: a solid ramp that carries the slope from the joint down to the ground, and
// the bridge keeps its height to the joint. Visual only, like every bridge height here.
import { chainIdOf, JOINT_SNAP_METERS, type BridgeChain } from './bridge-chains';
import {
  cumulative,
  dist,
  lineAngleDeg,
  pointAt,
  projectOnSegment,
  type LocalFrame,
  type XY,
} from './bridge-geo';

/** An approach keeps this much of the slip road from its joint: the longest ease (80 m) plus 10 m. */
export const APPROACH_MAX_METERS = 90;
/** Bearing change (degrees) above which a ground ramp does not continue the bridge ramp. */
export const APPROACH_MAX_ANGLE_DEG = 35;
/** An approach end this close to a bridge's span merges into it (metres). */
export const SPAN_SNAP_METERS = JOINT_SNAP_METERS + 0.5;
const MIN_APPROACH_METERS = 5;

type End = 0 | 1;

const endPoint = (c: BridgeChain, end: End): XY =>
  (end === 0 ? c.xy[0] : c.xy[c.xy.length - 1]) as XY;

/** Unit direction pointing out of the chain at one end. */
function outward(c: BridgeChain, end: End): [number, number] {
  const n = c.xy.length;
  const a = (end === 0 ? c.xy[1] : c.xy[n - 2]) as XY;
  const b = endPoint(c, end);
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/** Arc length of the nearest point of `chain` to `p`, and the distance to it. */
export function projectOnChain(chain: BridgeChain, p: XY): { s: number; d: number } {
  let bestS = 0;
  let bestD2 = Infinity;
  for (let i = 0; i + 1 < chain.xy.length; i += 1) {
    const { d2, u } = projectOnSegment(p, chain.xy[i] as XY, chain.xy[i + 1] as XY);
    if (d2 < bestD2) {
      const a = chain.cum[i] as number;
      bestD2 = d2;
      bestS = a + u * ((chain.cum[i + 1] as number) - a);
    }
  }
  return { s: bestS, d: Math.sqrt(bestD2) };
}

/**
 * Pure. Whether approach `a` at its end `ae` continues bridge `b` at its end `be`: the ends meet,
 * `b` is a slip road (`ramp`), and the road goes on within 35 degrees. A plain bridge end with a slip
 * road at it is not continued: the main road goes on at ground level there.
 */
export function continuesRamp(a: BridgeChain, ae: End, b: BridgeChain, be: End): boolean {
  if (!a.approach || b.approach || !b.ramp) return false;
  if (dist(endPoint(a, ae), endPoint(b, be)) > JOINT_SNAP_METERS) return false;
  const oa = outward(a, ae);
  const ob = outward(b, be);
  // Out of `b` into `a` and out of `a` into `b` point opposite ways on a continuing road.
  return -(oa[0] * ob[0] + oa[1] * ob[1]) >= Math.cos((APPROACH_MAX_ANGLE_DEG * Math.PI) / 180);
}

/**
 * Pure. Where approach `a`'s end `ae` merges into bridge `b`'s span: the arc length on `b`, or null.
 * The end must lie within 2 m of the span, away from its ends, at a shallow angle (a merge, not a
 * road passing under).
 */
export function spanJoin(a: BridgeChain, ae: End, b: BridgeChain): number | null {
  if (!a.approach || b.approach) return null;
  const p = endPoint(a, ae);
  const { s, d } = projectOnChain(b, p);
  if (d > SPAN_SNAP_METERS || s <= JOINT_SNAP_METERS || s >= b.length - JOINT_SNAP_METERS) {
    return null;
  }
  const t = pointAt(b.xy, b.cum, s).t;
  const o = outward(a, ae);
  return lineAngleDeg(o[0], o[1], t[0], t[1]) <= APPROACH_MAX_ANGLE_DEG ? s : null;
}

/** The highest bridge layer approach `c`'s end joins, or null. */
function joinLayer(c: BridgeChain, end: End, bridges: readonly BridgeChain[]): number | null {
  let layer: number | null = null;
  for (const b of bridges) {
    if (
      continuesRamp(c, end, b, 0) ||
      continuesRamp(c, end, b, 1) ||
      spanJoin(c, end, b) !== null
    ) {
      layer = Math.max(layer ?? 0, b.layer);
    }
  }
  return layer;
}

/** Pure. The part of `line` between arc lengths `from` and `to`. */
export function slicePolyline(line: readonly XY[], from: number, to: number): XY[] {
  const cum = cumulative(line);
  const out: XY[] = [pointAt(line, cum, from).p];
  for (let i = 0; i < line.length; i += 1) {
    const s = cum[i] as number;
    if (s > from && s < to) out.push(line[i] as XY);
  }
  out.push(pointAt(line, cum, to).p);
  return out;
}

/**
 * Pure. Bridge chains unchanged, plus the approach chains that join one: trimmed to the 90 m next to
 * their joint (both ends joined: kept whole), and given the layer of the bridge they join. Approach
 * candidates that join nothing are ordinary ground ramps and are dropped.
 */
export function stackApproaches(chains: readonly BridgeChain[], frame: LocalFrame): BridgeChain[] {
  const bridges = chains.filter((c) => !c.approach);
  const out: BridgeChain[] = [...bridges];
  const seen = new Set<string>();
  for (const c of chains) {
    if (!c.approach || c.xy.length < 2) continue;
    const j0 = joinLayer(c, 0, bridges);
    const j1 = joinLayer(c, 1, bridges);
    if (j0 === null && j1 === null) continue;
    let xy: readonly XY[] = c.xy;
    let openStart = c.openStart;
    let openEnd = c.openEnd;
    if ((j0 === null || j1 === null) && c.length > APPROACH_MAX_METERS) {
      if (j0 !== null) {
        xy = slicePolyline(c.xy, 0, APPROACH_MAX_METERS);
        openEnd = false;
      } else {
        xy = slicePolyline(c.xy, c.length - APPROACH_MAX_METERS, c.length);
        openStart = false;
      }
    }
    const cum = cumulative(xy);
    const length = cum[cum.length - 1] as number;
    if (length < MIN_APPROACH_METERS) continue;
    const layer = Math.max(j0 ?? 0, j1 ?? 0);
    const id = chainIdOf(frame, layer, true, xy);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...c, id, layer, xy, cum, length, openStart, openEnd });
  }
  return out;
}
