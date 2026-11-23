// Camera_Rig (Requirements 21.2, 21.3, 21.4, 21.18, 22.4 to 22.7, 22.9, 22.11). Pure view
// and follow math: no map, no DOM, no clock. The follow smoothing runs on the real
// (wall-clock) frame delta, never on the clock's scaled delta (21.18, PB-29).
//
// Internally the follow state is kept in a local east-north plane (metres) around a fixed
// origin, so that splitting one total `dt` into different steps gives the same camera to
// far better than the 1e-9 m of Property 25; longitude and latitude are derived from it.
import type { BboxWgs84 } from '@simtj/contracts';
import {
  CAMERA_MAX_DT_SECONDS,
  ENTRY_PITCH_DEGREES,
  FOLLOW_DEADZONE_METERS,
  FOLLOW_ENTRY_ZOOM,
  FOLLOW_ENTRY_ZOOM_THRESHOLD,
  FOLLOW_LOOKAHEAD_FULL_SPEED_MPS,
  FOLLOW_LOOKAHEAD_MAX_METERS,
  FOLLOW_MAX_ROTATION_DEG_PER_SECOND,
  FOLLOW_MAX_VERTICAL_ACCEL_MPS2,
  FOLLOW_MAX_VERTICAL_SPEED_MPS,
  FOLLOW_RATE_AT_16X,
  FOLLOW_RATE_AT_1X,
  FOLLOW_SNAP_DISTANCE_METERS,
  STOPPED_SPEED_MPS,
} from './constants.js';
import type { LngLat } from './height.js';

export interface RigView {
  center: LngLat;
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface RigLimits {
  minZoom: number;
  maxZoom: number;
  pitchMin: number;
  pitchMax: number;
  bounds: BboxWgs84;
}

export type CameraOp =
  | { kind: 'pan'; dxViewport: number; dyViewport: number }
  | { kind: 'rotate'; degrees: number }
  | { kind: 'tilt'; degrees: number }
  | { kind: 'zoom'; delta: number }
  | { kind: 'reset' };

const METERS_PER_DEGREE_LAT = 111_320;
const WEB_MERCATOR_METERS_PER_PIXEL_AT_ZOOM_0 = 156_543.03392;
const DEG_TO_RAD = Math.PI / 180;

function metersPerDegreeLon(latDeg: number): number {
  return METERS_PER_DEGREE_LAT * Math.cos(latDeg * DEG_TO_RAD);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Finite value, else `fallback`. */
function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * The zoom a follow starts at (27.12): a view wider than `FOLLOW_ENTRY_ZOOM_THRESHOLD` goes in to
 * `FOLLOW_ENTRY_ZOOM`; a closer view keeps the user's zoom. Never zooms out.
 */
export function followEntryZoom(currentZoom: number): number {
  if (!Number.isFinite(currentZoom)) return FOLLOW_ENTRY_ZOOM;
  return currentZoom < FOLLOW_ENTRY_ZOOM_THRESHOLD ? FOLLOW_ENTRY_ZOOM : currentZoom;
}

/** Wraps a bearing to (-180, 180]. */
export function wrapBearing(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const m = ((deg % 360) + 360) % 360;
  const wrapped = m > 180 ? m - 360 : m;
  return wrapped === 0 ? 0 : wrapped;
}

/** Signed shortest-arc difference `to - from` in (-180, 180]. */
function shortestDelta(from: number, to: number): number {
  const d = ((((to - from) % 360) + 540) % 360) - 180;
  return d === -180 ? 180 : d;
}

/** Pitch, zoom and center inside their limits; bearing wrapped to (-180, 180] (21.2, 21.3). */
export function clampView(v: RigView, l: RigLimits): RigView {
  const [minLon, minLat, maxLon, maxLat] = l.bounds;
  return {
    center: [
      clamp(finiteOr(v.center[0], (minLon + maxLon) / 2), minLon, maxLon),
      clamp(finiteOr(v.center[1], (minLat + maxLat) / 2), minLat, maxLat),
    ],
    zoom: clamp(finiteOr(v.zoom, l.minZoom), l.minZoom, l.maxZoom),
    bearing: wrapBearing(v.bearing),
    pitch: clamp(finiteOr(v.pitch, l.pitchMin), l.pitchMin, l.pitchMax),
  };
}

/**
 * One keyboard or button step (21.4). A pan is a fraction of the viewport and is
 * screen-relative: "up" is toward the current bearing. The result is clamped.
 */
export function applyCameraOp(
  v: RigView,
  op: CameraOp,
  l: RigLimits,
  viewportPx: { w: number; h: number },
): RigView {
  switch (op.kind) {
    case 'pan': {
      const metersPerPixel =
        (WEB_MERCATOR_METERS_PER_PIXEL_AT_ZOOM_0 * Math.cos(v.center[1] * DEG_TO_RAD)) /
        2 ** v.zoom;
      const dx = finiteOr(op.dxViewport, 0) * viewportPx.w * metersPerPixel;
      const dy = finiteOr(op.dyViewport, 0) * viewportPx.h * metersPerPixel;
      const theta = v.bearing * DEG_TO_RAD;
      // Screen right is (cos θ, -sin θ) in (east, north); screen down is (-sin θ, -cos θ).
      const east = dx * Math.cos(theta) - dy * Math.sin(theta);
      const north = -dx * Math.sin(theta) - dy * Math.cos(theta);
      return clampView(
        {
          ...v,
          center: [
            v.center[0] + east / metersPerDegreeLon(v.center[1]),
            v.center[1] + north / METERS_PER_DEGREE_LAT,
          ],
        },
        l,
      );
    }
    case 'rotate':
      return clampView({ ...v, bearing: v.bearing + finiteOr(op.degrees, 0) }, l);
    case 'tilt':
      return clampView({ ...v, pitch: v.pitch + finiteOr(op.degrees, 0) }, l);
    case 'zoom':
      return clampView({ ...v, zoom: v.zoom + finiteOr(op.delta, 0) }, l);
    case 'reset':
      return clampView({ ...v, bearing: 0, pitch: ENTRY_PITCH_DEGREES }, l);
  }
}

// --- Follow -----------------------------------------------------------------------

export interface FollowParams {
  rateAt1x: number;
  rateAt16x: number;
  deadzoneMeters: number;
  lookAheadMaxMeters: number;
  lookAheadFullSpeedMps: number;
  snapDistanceMeters: number;
  stoppedSpeedMps: number;
  maxDtSeconds: number;
  maxRotationDegPerSecond: number;
  maxVerticalSpeedMps: number;
  maxVerticalAccelMps2: number;
}

/** The follow parameters of `constants.ts`. */
export const DEFAULT_FOLLOW_PARAMS: FollowParams = Object.freeze({
  rateAt1x: FOLLOW_RATE_AT_1X,
  rateAt16x: FOLLOW_RATE_AT_16X,
  deadzoneMeters: FOLLOW_DEADZONE_METERS,
  lookAheadMaxMeters: FOLLOW_LOOKAHEAD_MAX_METERS,
  lookAheadFullSpeedMps: FOLLOW_LOOKAHEAD_FULL_SPEED_MPS,
  snapDistanceMeters: FOLLOW_SNAP_DISTANCE_METERS,
  stoppedSpeedMps: STOPPED_SPEED_MPS,
  maxDtSeconds: CAMERA_MAX_DT_SECONDS,
  maxRotationDegPerSecond: FOLLOW_MAX_ROTATION_DEG_PER_SECOND,
  maxVerticalSpeedMps: FOLLOW_MAX_VERTICAL_SPEED_MPS,
  maxVerticalAccelMps2: FOLLOW_MAX_VERTICAL_ACCEL_MPS2,
});

export interface FollowTargetState {
  position: LngLat;
  headingDeg: number;
  speedMps: number;
  groundHeightM: number;
}

type Plane = readonly [east: number, north: number];

export interface FollowState {
  /** Fixed reference point of the local plane, set by the first step. */
  origin: LngLat | null;
  /** Deadzone-limited focus, metres east and north of `origin`. */
  focusM: Plane;
  /** Eased camera center, metres east and north of `origin`. */
  cameraM: Plane;
  focus: LngLat | null;
  camera: LngLat | null;
  bearing: number | null;
  verticalOffsetM: number;
  verticalSpeedMps: number;
}

export interface FollowStep {
  state: FollowState;
  center: LngLat;
  bearing: number;
  verticalOffsetM: number;
  /** True when the camera was placed rather than eased: the controller uses `jumpTo`. */
  cut: boolean;
}

export const INITIAL_FOLLOW_STATE: FollowState = Object.freeze({
  origin: null,
  focusM: [0, 0] as const,
  cameraM: [0, 0] as const,
  focus: null,
  camera: null,
  bearing: null,
  verticalOffsetM: 0,
  verticalSpeedMps: 0,
});

/** The initial (null) follow state: the next `stepFollow` is a cut. */
export function initialFollowState(): FollowState {
  return INITIAL_FOLLOW_STATE;
}

/**
 * Follow rate per second: `rateAt1x` at speed 1 up to `rateAt16x` at speed 16,
 * linear on `log2(speed)`, and the 1x rate below 1 (22.4). Non-decreasing in speed.
 */
export function followRateForSpeed(
  speedMultiplier: number,
  p: Pick<FollowParams, 'rateAt1x' | 'rateAt16x'>,
): number {
  const s = Number.isFinite(speedMultiplier) && speedMultiplier > 1 ? speedMultiplier : 1;
  const x = clamp(Math.log2(s) / 4, 0, 1);
  return p.rateAt1x + (p.rateAt16x - p.rateAt1x) * x;
}

function toPlane(origin: LngLat, p: LngLat): Plane {
  return [
    (p[0] - origin[0]) * metersPerDegreeLon(origin[1]),
    (p[1] - origin[1]) * METERS_PER_DEGREE_LAT,
  ];
}

function fromPlane(origin: LngLat, m: Plane): LngLat {
  return [
    origin[0] + m[0] / metersPerDegreeLon(origin[1]),
    origin[1] + m[1] / METERS_PER_DEGREE_LAT,
  ];
}

/** Clamps a plane point so that its lon/lat lies inside `bounds`. */
function clampPlane(origin: LngLat, m: Plane, bounds: BboxWgs84): Plane {
  const [minLon, minLat, maxLon, maxLat] = bounds;
  const lo = toPlane(origin, [minLon, minLat]);
  const hi = toPlane(origin, [maxLon, maxLat]);
  return [clamp(m[0], lo[0], hi[0]), clamp(m[1], lo[1], hi[1])];
}

/** Moves `focus` only by the part of the offset that exceeds the Deadzone (22.5). */
function deadzone(focus: number, target: number, half: number): number {
  const offset = target - focus;
  if (Math.abs(offset) <= half) return focus;
  return target - Math.sign(offset) * half;
}

/**
 * One follow step (22.4 to 22.7, 22.9, 22.11). `wallDtSeconds` is the real frame
 * delta, clamped here to `[0, maxDtSeconds]`; the clock's scaled delta never reaches
 * the rig. Returns a center, a bearing and a vertical offset, never a pitch or zoom.
 */
export function stepFollow(
  s: FollowState,
  t: FollowTargetState,
  wallDtSeconds: number,
  speedMultiplier: number,
  p: FollowParams,
  l: RigLimits,
  reducedMotion: boolean,
): FollowStep {
  const dt = clamp(finiteOr(wallDtSeconds, 0), 0, p.maxDtSeconds);
  const heading = wrapBearing(finiteOr(t.headingDeg, 0));
  const speed = Math.max(0, finiteOr(t.speedMps, 0));
  const ground = finiteOr(t.groundHeightM, 0);
  const first = s.origin === null || s.camera === null || s.bearing === null;
  const origin: LngLat = s.origin ?? [t.position[0], t.position[1]];
  const targetM = toPlane(origin, t.position);

  const finish = (
    focusM: Plane,
    cameraM: Plane,
    bearing: number,
    verticalOffsetM: number,
    verticalSpeedMps: number,
    cut: boolean,
  ): FollowStep => {
    const [minLon, minLat, maxLon, maxLat] = l.bounds;
    const raw = fromPlane(origin, cameraM);
    // Rounding in the plane round trip must never put the center outside the bounds (21.3).
    const camera: LngLat = [clamp(raw[0], minLon, maxLon), clamp(raw[1], minLat, maxLat)];
    return {
      state: {
        origin,
        focusM,
        cameraM,
        focus: fromPlane(origin, focusM),
        camera,
        bearing,
        verticalOffsetM,
        verticalSpeedMps,
      },
      center: camera,
      bearing,
      verticalOffsetM,
      cut,
    };
  };

  // Look-ahead along the frame heading, never along consecutive positions (3.3).
  const lookMagnitude =
    speed < p.stoppedSpeedMps
      ? 0
      : p.lookAheadMaxMeters * Math.min(1, speed / p.lookAheadFullSpeedMps);
  const headingRad = heading * DEG_TO_RAD;
  const lookAhead: Plane = [
    lookMagnitude * Math.sin(headingRad),
    lookMagnitude * Math.cos(headingRad),
  ];

  if (reducedMotion) {
    // No easing, no look-ahead, bearing fixed after the first step, vertical set directly.
    if (first) {
      const placed = clampPlane(origin, targetM, l.bounds);
      return finish(targetM, placed, heading, ground, 0, true);
    }
    const [camE, camN] = s.cameraM;
    const inside =
      Math.abs(targetM[0] - camE) <= p.deadzoneMeters &&
      Math.abs(targetM[1] - camN) <= p.deadzoneMeters;
    const bearing = s.bearing as number;
    if (inside) return finish(s.focusM, s.cameraM, bearing, ground, 0, false);
    return finish(targetM, clampPlane(origin, targetM, l.bounds), bearing, ground, 0, true);
  }

  if (first) {
    const goal = clampPlane(
      origin,
      [targetM[0] + lookAhead[0], targetM[1] + lookAhead[1]],
      l.bounds,
    );
    return finish(targetM, goal, heading, ground, 0, true);
  }

  // Stage 1: the Deadzone moves the focus by the overflow only.
  const focusM: Plane = [
    deadzone(s.focusM[0], targetM[0], p.deadzoneMeters),
    deadzone(s.focusM[1], targetM[1], p.deadzoneMeters),
  ];
  const goal = clampPlane(origin, [focusM[0] + lookAhead[0], focusM[1] + lookAhead[1]], l.bounds);

  // A far target is a cut (22.9).
  const distance = Math.hypot(goal[0] - s.cameraM[0], goal[1] - s.cameraM[1]);
  if (distance > p.snapDistanceMeters) {
    return finish(focusM, goal, s.bearing as number, s.verticalOffsetM, s.verticalSpeedMps, true);
  }

  // Stage 2: one exponential toward the goal. Splitting dt gives the same camera.
  const rate = followRateForSpeed(speedMultiplier, p);
  const alpha = 1 - Math.exp(-rate * dt);
  const cameraM: Plane = [
    s.cameraM[0] + (goal[0] - s.cameraM[0]) * alpha,
    s.cameraM[1] + (goal[1] - s.cameraM[1]) * alpha,
  ];

  // Bearing: ease by the shortest arc, then cap the turn per second (22.7).
  const current = s.bearing as number;
  const maxTurn = p.maxRotationDegPerSecond * dt;
  const eased = shortestDelta(current, heading) * alpha;
  const turn = clamp(eased, -maxTurn, maxTurn);
  const bearing = wrapBearing(current + turn);

  // Vertical offset: accel cap, then speed cap, then integrate (semi-implicit).
  let verticalSpeed = s.verticalSpeedMps;
  let verticalOffset = s.verticalOffsetM;
  if (dt > 0) {
    const desiredSpeed = (ground - verticalOffset) * rate;
    const accel = clamp(
      (desiredSpeed - verticalSpeed) / dt,
      -p.maxVerticalAccelMps2,
      p.maxVerticalAccelMps2,
    );
    verticalSpeed = clamp(
      verticalSpeed + accel * dt,
      -p.maxVerticalSpeedMps,
      p.maxVerticalSpeedMps,
    );
    verticalOffset += verticalSpeed * dt;
  }

  return finish(focusM, cameraM, bearing, verticalOffset, verticalSpeed, false);
}
