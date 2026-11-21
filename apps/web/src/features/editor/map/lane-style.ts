// Lane drawing in meters, not pixels (Requirement 26). MapLibre line widths are pixels, so a lane
// of `w` meters needs `w * 2^zoom / (circumference/512 * cos(latitude))` pixels. That is exactly
// exponential in zoom with base 2, so an `interpolate` with `['exponential', 2]` between two zoom
// stops reproduces it at every zoom in between (a constant added to both stops stays exact).
import { MAP_COLOR } from './palette';

/** Meters per pixel at zoom 0 on the equator for 512 px tiles (MapLibre): 40 075 016.686 / 512. */
export const METERS_PER_PIXEL_Z0 = 40_075_016.686 / 512;
/** Lanes, connections and junction shapes replace the one-line-per-edge view from this zoom. */
export const LANE_MIN_ZOOM = 16;
/** Direction arrows and bus labels need room; they appear from this zoom. */
export const LANE_DETAIL_ZOOM = 17;
const ZOOM_LO = 14;
const ZOOM_HI = 22;

/** Pixels that one meter spans at `zoom` and `latitudeDeg`. */
export function pixelsPerMeter(zoom: number, latitudeDeg: number): number {
  return 2 ** zoom / (METERS_PER_PIXEL_Z0 * Math.cos((latitudeDeg * Math.PI) / 180));
}

export interface WidthOptions {
  /** Multiplies the width: `-0.5` gives the offset of a lane's left boundary. Default 1. */
  readonly factor?: number;
  /** Pixels added at every zoom (casing, glow). Default 0. */
  readonly extraPx?: number;
  /**
   * A boolean expression: the width is 0 where it is false (selection glow). It sits inside the
   * stop outputs because MapLibre only allows `['zoom']` at the top level of an expression.
   */
  readonly when?: unknown;
  /** The feature property that holds the width in meters. Default `widthMeters`. */
  readonly property?: string;
}

/** A `line-width` (or `line-offset`) expression whose value is the lane width in pixels. */
export function laneWidthExpression(latitudeDeg: number, options: WidthOptions = {}): unknown[] {
  const { factor = 1, extraPx = 0, property = 'widthMeters', when } = options;
  const stop = (zoom: number): unknown => {
    const scaled = ['*', ['get', property], factor * pixelsPerMeter(zoom, latitudeDeg)];
    const width = extraPx === 0 ? scaled : ['+', scaled, extraPx];
    return when === undefined ? width : ['case', when, width, 0];
  };
  return [
    'interpolate',
    ['exponential', 2],
    ['zoom'],
    ZOOM_LO,
    stop(ZOOM_LO),
    ZOOM_HI,
    stop(ZOOM_HI),
  ];
}

/** Lane fill by class; closed and non-vehicle lanes use the aux layers, so they only need a color. */
export const LANE_FILL_COLOR: unknown[] = [
  'match',
  ['get', 'laneClass'],
  'bus',
  MAP_COLOR.busLane,
  'vehicle',
  MAP_COLOR.laneFill,
  MAP_COLOR.auxLane,
];
