// Camera model (Requirements 1.1 to 1.3). Entering 3D keeps the place and raises
// a flat pitch; the Map_Provider may clamp a requested view, and `reconcileCamera`
// says what to write back to the shared view.
import {
  CAMERA_BEARING_TOLERANCE_DEG,
  CAMERA_CENTER_TOLERANCE_DEG,
  ENTRY_PITCH_DEGREES,
  ENTRY_PITCH_MIN_DEGREES,
} from './constants.js';
import type { LngLat } from './height.js';

export interface CameraView {
  center: LngLat;
  zoom: number;
  bearing: number;
  pitch: number;
}

/** A pitch below `ENTRY_PITCH_MIN_DEGREES` becomes `ENTRY_PITCH_DEGREES`; the rest is unchanged. */
export function deriveEntryCamera(v: CameraView): CameraView {
  return {
    center: [v.center[0], v.center[1]],
    zoom: v.zoom,
    bearing: v.bearing,
    pitch: v.pitch < ENTRY_PITCH_MIN_DEGREES ? ENTRY_PITCH_DEGREES : v.pitch,
  };
}

function bearingDifference(a: number, b: number): number {
  const d = Math.abs(((((a - b) % 360) + 540) % 360) - 180);
  return d;
}

/**
 * `null` when `actual` matches `requested` within the tolerances (center, bearing)
 * and exactly (zoom, pitch); otherwise `actual`, the value to write back (1.3).
 */
export function reconcileCamera(requested: CameraView, actual: CameraView): CameraView | null {
  const same =
    Math.abs(requested.center[0] - actual.center[0]) <= CAMERA_CENTER_TOLERANCE_DEG &&
    Math.abs(requested.center[1] - actual.center[1]) <= CAMERA_CENTER_TOLERANCE_DEG &&
    bearingDifference(requested.bearing, actual.bearing) <= CAMERA_BEARING_TOLERANCE_DEG &&
    requested.zoom === actual.zoom &&
    requested.pitch === actual.pitch;
  return same ? null : actual;
}
