// Congestion flow ribbons (Requirement 28, P1): pure geometry and motion rules for the animated
// ribbon the Congestion_Layer draws under the vehicles. The CLASS (color, opacity) of an edge is
// still decided only by `congestion-ramp.ts`; this file decides the SHAPE of a ribbon and HOW FAST
// its bands move. No DOM, WebGL, network or timer: the clock value is a parameter.
import { localFrame, toLngLat, toLocal, type Pos } from './scene/local-meters.js';

/** SUMO's default lane width, used because the roads artifact carries a lane count, not a width. */
export const DEFAULT_LANE_WIDTH_METERS = 3.2;
/** Gap between a ribbon and the edge of its lane on each side, so the road stays readable. */
export const RIBBON_INSET_METERS = 0.6;
/** Gap left between the end of a ribbon and the end of its edge (the junction). */
export const RIBBON_END_GAP_METERS = 1;
/** Segments of each rounded end. */
export const RIBBON_CAP_SEGMENTS = 6;
/** Lower bound on the half miter length, so a sharp bend cannot throw a spike across the road. */
const MITER_LIMIT = 2;
/** An edge shorter than this (after trimming) gets no ribbon. */
export const MIN_RIBBON_LENGTH_METERS = 1;

/** One lane strip: signed offset of its centre (positive = left of travel) and its drawn width. */
export interface LaneStrip {
  readonly laneIndex: number;
  readonly offsetMeters: number;
  readonly widthMeters: number;
}

/**
 * Strips of an edge whose `laneCount` lanes are centred on the edge shape (SUMO `spreadType`
 * `center`, which the Zona Río network uses). Lane 0 is the rightmost. Each strip is narrower than
 * its lane by `insetMeters` on both sides.
 */
export function laneStrips(
  laneCount: number,
  laneWidthMeters: number = DEFAULT_LANE_WIDTH_METERS,
  insetMeters: number = RIBBON_INSET_METERS,
): LaneStrip[] {
  const count = Number.isFinite(laneCount) ? Math.max(1, Math.floor(laneCount)) : 1;
  const width = Math.max(0.1, laneWidthMeters - 2 * insetMeters);
  return Array.from({ length: count }, (_, i) => ({
    laneIndex: i,
    offsetMeters: (i - (count - 1) / 2) * laneWidthMeters,
    widthMeters: width,
  }));
}

/** Vertices of one ribbon. `u` is metres along the travel direction, `v` is -1 (right) to +1 (left). */
export interface RibbonMesh {
  /** WGS84 `[longitude, latitude]` per vertex. */
  readonly positions: readonly Pos[];
  readonly u: readonly number[];
  readonly v: readonly number[];
  /**
   * Per vertex, interleaved `[east, north]`: how far the vertex moves, in metres, per metre the
   * ribbon's half width grows. The layer widens a ribbon at overview zoom with it (no rebuild).
   */
  readonly spread: readonly number[];
  /** Triangle indices into the vertex arrays above. */
  readonly indices: readonly number[];
  /** Length of the source line in metres. */
  readonly lengthMeters: number;
}

type XY = readonly [number, number];

function dedupe(points: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last === undefined || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) out.push(p);
  }
  return out;
}

/** The point at distance `s` along `pts` and the unit direction there. */
function pointAt(pts: readonly XY[], s: number): { p: XY; d: XY } {
  let rest = s;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i] as XY;
    const b = pts[i + 1] as XY;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (rest <= len || i + 2 === pts.length) {
      const k = len === 0 ? 0 : Math.min(1, Math.max(0, rest / len));
      return {
        p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k],
        d: [(b[0] - a[0]) / len, (b[1] - a[1]) / len],
      };
    }
    rest -= len;
  }
  const last = pts[pts.length - 1] as XY;
  return { p: last, d: [1, 0] };
}

/** `pts` between distances `from` and `to` along it, with exact end points. */
function trim(pts: readonly XY[], from: number, to: number): XY[] {
  const out: XY[] = [pointAt(pts, from).p];
  let travelled = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i] as XY;
    const b = pts[i + 1] as XY;
    travelled += Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (travelled > from && travelled < to) out.push(b);
  }
  out.push(pointAt(pts, to).p);
  return dedupe(out);
}

/**
 * One flat ribbon along `line` (WGS84, in the direction of travel), `widthMeters` wide, centred
 * `offsetMeters` to the left of the line (negative: to the right). The ends are rounded: the body is
 * trimmed by the cap depth and a half ellipse of that depth closes each end, so the ribbon never
 * reaches past the end of the line. Returns `null` when the line is too short for a ribbon.
 */
export function buildRibbon(
  line: readonly Pos[],
  widthMeters: number,
  offsetMeters = 0,
  capSegments: number = RIBBON_CAP_SEGMENTS,
): RibbonMesh | null {
  const first = line[0];
  if (first === undefined || !(widthMeters > 0)) return null;
  const frame = localFrame(first[0], first[1]);
  const all = dedupe(line.map((p) => toLocal(frame, p)));
  if (all.length < 2) return null;
  let total = 0;
  for (let i = 0; i + 1 < all.length; i += 1) {
    const a = all[i] as XY;
    const b = all[i + 1] as XY;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const half = widthMeters / 2;
  const capDepth = Math.min(half, Math.max(0, (total - 2 * RIBBON_END_GAP_METERS) / 4));
  const start = RIBBON_END_GAP_METERS + capDepth;
  const end = total - RIBBON_END_GAP_METERS - capDepth;
  if (end - start < MIN_RIBBON_LENGTH_METERS) return null;

  const pts = trim(all, start, end);
  if (pts.length < 2) return null;
  // Left unit normal of each segment, and the miter normal (scaled) at each vertex.
  const normals: XY[] = [];
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i] as XY;
    const b = pts[i + 1] as XY;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    normals.push([-(b[1] - a[1]) / len, (b[0] - a[0]) / len]);
  }
  const miter: XY[] = pts.map((_, i) => {
    const n1 = normals[Math.max(0, i - 1)] as XY;
    const n2 = normals[Math.min(normals.length - 1, i)] as XY;
    const sx = n1[0] + n2[0];
    const sy = n1[1] + n2[1];
    const sl = Math.hypot(sx, sy);
    if (sl < 1e-9) return n1;
    const cos = (sx / sl) * n1[0] + (sy / sl) * n1[1];
    const scale = Math.min(MITER_LIMIT, 1 / Math.max(cos, 1e-6));
    return [(sx / sl) * scale, (sy / sl) * scale];
  });

  const xy: XY[] = [];
  const u: number[] = [];
  const v: number[] = [];
  const spread: number[] = [];
  const indices: number[] = [];
  const push = (x: number, y: number, uu: number, vv: number, sx = 0, sy = 0): number => {
    xy.push([x, y]);
    u.push(uu);
    v.push(vv);
    spread.push(sx, sy);
    return xy.length - 1;
  };
  // Body: a left and a right vertex per line vertex.
  let along = start;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i] as XY;
    if (i > 0) {
      const prev = pts[i - 1] as XY;
      along += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    }
    const m = miter[i] as XY;
    push(
      p[0] + m[0] * (offsetMeters + half),
      p[1] + m[1] * (offsetMeters + half),
      along,
      1,
      m[0],
      m[1],
    );
    push(
      p[0] + m[0] * (offsetMeters - half),
      p[1] + m[1] * (offsetMeters - half),
      along,
      -1,
      -m[0],
      -m[1],
    );
  }
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const l0 = 2 * i;
    indices.push(l0, l0 + 1, l0 + 2, l0 + 1, l0 + 3, l0 + 2);
  }
  // Rounded ends: a fan of half-ellipse points (half-width `half`, depth `capDepth`).
  const cap = (at: number, sign: 1 | -1): void => {
    const p = pts[at] as XY;
    const m = miter[at] as XY;
    const n = normals[Math.min(normals.length - 1, Math.max(0, at === 0 ? 0 : at - 1))] as XY;
    // Tangent: forward at the end (sign +1), backward at the start (sign -1).
    const tangent: XY = [n[1] * sign, -n[0] * sign];
    const uu = at === 0 ? start : along;
    const centre = push(p[0] + m[0] * offsetMeters, p[1] + m[1] * offsetMeters, uu, 0);
    let previous = -1;
    for (let k = 0; k <= capSegments; k += 1) {
      const phi = (k / capSegments) * Math.PI;
      const side = Math.cos(phi) * half;
      const bulge = Math.sin(phi) * capDepth;
      const mx = m[0] / Math.hypot(m[0], m[1]);
      const my = m[1] / Math.hypot(m[0], m[1]);
      // The cap grows with the body: its half ellipse scales by (half + w) / half.
      const perMetre = half > 0 ? 1 / half : 0;
      const vertex = push(
        p[0] + m[0] * offsetMeters + mx * side + tangent[0] * bulge,
        p[1] + m[1] * offsetMeters + my * side + tangent[1] * bulge,
        uu + sign * bulge,
        Math.cos(phi),
        (mx * side + tangent[0] * bulge) * perMetre,
        (my * side + tangent[1] * bulge) * perMetre,
      );
      if (previous >= 0) {
        // Winding: counter-clockwise seen from above (the same as the body) at both ends.
        if (sign === 1) indices.push(centre, vertex, previous);
        else indices.push(centre, previous, vertex);
      }
      previous = vertex;
    }
  };
  cap(pts.length - 1, 1);
  cap(0, -1);
  return {
    positions: xy.map((p) => toLngLat(frame, p)),
    u,
    v,
    spread,
    indices,
    lengthMeters: total,
  };
}

// ---------------------------------------------------------------------------------------------
// Motion

/** Visual band speed in metres per second of SIMULATED time, per metre per second of mean speed. */
export const FLOW_RATE_PER_MPS = 1;
/** Bounds on the band speed: slow enough to read, never a blur. */
export const FLOW_MIN_RATE_MPS = 1.5;
export const FLOW_MAX_RATE_MPS = 16;
/** Band spacing along the ribbon: sparse streaks at the free-flow end, dense bands at the congested end. */
export const FLOW_SPARSE_SPACING_METERS = 30;
export const FLOW_DENSE_SPACING_METERS = 10;
/** Mean speed assumed per level only when an edge has a level but no speed (the metrics have both). */
const FLOW_FALLBACK_FAST_MPS = 11;
const FLOW_FALLBACK_SLOW_MPS = 1.5;

export interface FlowStyle {
  /** False for "No data": a static ribbon, no bands, no chevrons. */
  readonly animated: boolean;
  /** Band speed in metres per second of simulated time (0 when not animated). */
  readonly rateMps: number;
  /** Distance between band centres, metres (0 when not animated). */
  readonly spacingMeters: number;
  /** 0 = steady bands, 1 = bands that breathe (the congested end). */
  readonly pulse: number;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/**
 * Band speed for a mean speed: proportional to it (`FLOW_RATE_PER_MPS`, so the bands travel at the
 * simulated speed at playback speed 1) and clamped to `[FLOW_MIN_RATE_MPS, FLOW_MAX_RATE_MPS]`.
 * Non-decreasing in `meanSpeedMps`. A missing or non-finite speed gives the lower bound.
 */
export function flowRateForSpeed(meanSpeedMps: number | undefined): number {
  if (meanSpeedMps === undefined || !Number.isFinite(meanSpeedMps)) return FLOW_MIN_RATE_MPS;
  return clamp(meanSpeedMps * FLOW_RATE_PER_MPS, FLOW_MIN_RATE_MPS, FLOW_MAX_RATE_MPS);
}

/**
 * Motion of one edge. `levelIndex` is the index from `levelForValue` (`undefined` = no data) and
 * `levelCount` the number of levels of the ramp. The rate follows the edge's simulated mean speed
 * when there is one; the spacing and pulse follow the level (sparse and steady when free-flowing,
 * dense and breathing when congested).
 */
export function flowStyleFor(
  levelIndex: number | undefined,
  levelCount: number,
  meanSpeedMps: number | undefined,
): FlowStyle {
  if (levelIndex === undefined || levelCount < 1) {
    return { animated: false, rateMps: 0, spacingMeters: 0, pulse: 0 };
  }
  const severity = levelCount === 1 ? 0 : clamp(levelIndex / (levelCount - 1), 0, 1);
  const speed =
    meanSpeedMps !== undefined && Number.isFinite(meanSpeedMps)
      ? meanSpeedMps
      : FLOW_FALLBACK_FAST_MPS + (FLOW_FALLBACK_SLOW_MPS - FLOW_FALLBACK_FAST_MPS) * severity;
  return {
    animated: true,
    rateMps: flowRateForSpeed(speed),
    spacingMeters:
      FLOW_SPARSE_SPACING_METERS +
      (FLOW_DENSE_SPACING_METERS - FLOW_SPARSE_SPACING_METERS) * severity,
    pulse: severity * severity,
  };
}

/**
 * Distance the bands have travelled at simulation time `timeSeconds`: the shader's scroll offset.
 * It is a function of the Simulation_Clock value only, so it holds still while the clock holds
 * still (paused, blocked) and runs at the playback speed. Reduced motion: always 0.
 */
export function flowOffsetMeters(
  style: Pick<FlowStyle, 'animated' | 'rateMps'>,
  timeSeconds: number,
  reducedMotion: boolean,
): number {
  if (!style.animated || reducedMotion || !Number.isFinite(timeSeconds)) return 0;
  return style.rateMps * timeSeconds;
}

/** `#RRGGBB` to sRGB components in [0, 1], exactly as written (no color-space conversion). */
export function hexToRgb01(hex: string): [number, number, number] {
  const c = (i: number): number => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
  return [c(1), c(3), c(5)];
}

/** Highest total alpha a moving highlight band may add on top of the ribbon body. */
export const FLOW_BAND_MAX_ALPHA = 0.45;
/** How far a band's color is lightened toward white, from the class color (about +20 to 25 % lightness). */
export const FLOW_BAND_LIGHTEN = 0.35;

// ---------------------------------------------------------------------------------------------
// Zoom emphasis: zoomed out, the flow reads as lines and the vehicles step back.

/** At or above this zoom the ribbons keep their close-up look: ramp opacity, inset from the lane edges. */
export const FLOW_EMPHASIS_NEAR_ZOOM = 19;
/** At or below this zoom the ribbons are fully emphasised and the vehicles fully faded. */
export const FLOW_EMPHASIS_FAR_ZOOM = 16.5;
/** Body alpha of a ribbon with data at full emphasis (the close-up alpha comes from the ramp). */
export const FLOW_FAR_BODY_ALPHA = 0.85;
/** Metres each side of a ribbon grows at full emphasis: the inset, so the ribbon fills its lane. */
export const FLOW_FAR_WIDEN_METERS = RIBBON_INSET_METERS;
/** Vehicle opacity at full emphasis: still visible, but the flow lines lead. */
export const VEHICLE_FAR_OPACITY = 0.35;

/**
 * Flow emphasis at a zoom level, in [0, 1]: 0 at or above `FLOW_EMPHASIS_NEAR_ZOOM`, 1 at or below
 * `FLOW_EMPHASIS_FAR_ZOOM`, a smoothstep between. Non-increasing in `zoom`. NaN and +Infinity give
 * 0 (the close-up look), -Infinity gives 1.
 */
export function flowZoomEmphasis(zoom: number): number {
  if (!Number.isFinite(zoom)) return zoom === Number.NEGATIVE_INFINITY ? 1 : 0;
  const x = clamp(
    (FLOW_EMPHASIS_NEAR_ZOOM - zoom) / (FLOW_EMPHASIS_NEAR_ZOOM - FLOW_EMPHASIS_FAR_ZOOM),
    0,
    1,
  );
  return x * x * (3 - 2 * x);
}

/**
 * Vehicle opacity at a zoom level, in [`VEHICLE_FAR_OPACITY`, 1]: 1 close up, fading as the flow
 * emphasis rises. Non-decreasing in `zoom`.
 */
export function vehicleOpacityForZoom(zoom: number): number {
  return 1 - (1 - VEHICLE_FAR_OPACITY) * flowZoomEmphasis(zoom);
}
/**
 * SUMO internal edges (`:J1_0`: the lanes inside a junction) get no ribbon: the crossing paths of an
 * intersection would draw as a tangle, and a vehicle there is not on a road segment.
 */
export function isInternalEdgeId(edgeId: string): boolean {
  return edgeId.startsWith(':');
}
