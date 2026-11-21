// Replay 2D rendering constants. Every number here is a HYPOTHESIS (A-20): a legible starting point
// for icon sizes and the icon-to-circle zoom, not a measured result. `PERFORMANCE.md` ("Replay 2D")
// records what was and was not measured; nothing here is a claim of capacity.
import { VEHICLE_MESH_SPECS, type IconClass } from '@simtj/playback';

/** Icons show from this zoom; below it, circles show (17.8). Hypothesis (A-20). */
export const ICON_MIN_ZOOM = 15;

/** `icon-size` stops `[zoom, size]`, with `pixelRatio` 2 images (A-20, hypothesis). */
export const ICON_SIZE_STOPS: readonly (readonly [number, number])[] = [
  [15, 0.35],
  [17, 0.6],
  [19, 1.0],
];

/** `circle-radius` stops `[zoom, px]` below `ICON_MIN_ZOOM` (A-20, hypothesis). */
export const CIRCLE_RADIUS_STOPS: readonly (readonly [number, number])[] = [
  [11, 2],
  [ICON_MIN_ZOOM, 4],
];

/** Minimum gap between `onStats` calls: at most 4 per second (16.5). */
export const STATS_INTERVAL_MS = 250;

/** Okabe-Ito colors of the matching 3D mesh specs, so 2D and 3D agree on a class. */
export const ICON_CLASS_COLORS: Readonly<Record<IconClass, string>> = {
  car: VEHICLE_MESH_SPECS.passenger.color,
  truck: VEHICLE_MESH_SPECS.truck.color,
  bus: VEHICLE_MESH_SPECS.bus.color,
  generic: VEHICLE_MESH_SPECS.__generic.color,
};
