// Congestion levels (Requirement 5 amended, Requirement 28, P1; per-edge data is the EdgeMetrics
// document of the result manifest, X-02). The function that colors an edge is the function that
// draws it: the Congestion_Layer writes `colorForValue` and `opacityForValue` into the roads
// GeoJSON (5.6). The scale is DISCRETE: four traffic levels with no interpolation between them.
export interface CongestionLevel {
  /** Stable id used for the legend label key. */
  id: string;
  /** Inclusive lower bound of the level. Strictly increasing across a scale. */
  from: number;
  color: `#${string}`;
  /** Line opacity of the level, in (0, 1). */
  opacity: number;
}
export interface ColorRamp {
  metric: string;
  /** At least 2 levels, ordered from the least to the most congested. */
  levels: readonly CongestionLevel[];
  noDataColor: '#9E9E9E';
  /** Line opacity of "No data", lower than every level so missing data stays in the background. */
  noDataOpacity: number;
}
/**
 * Four traffic levels on `occupancyPercent`, a WHOLE-RUN average per edge, not a peak and not a
 * live reading. Breakpoints are hypotheses (A-18), set after measuring the real baseline: of 645
 * edges the median is 0.04 %, the 95th percentile 0.86 %, the 99th 6.77 % and the maximum 37.54 %.
 * On that run 628 edges are Free-flowing, 10 Moderate, 4 Heavy and 3 Congested.
 *
 * Colors are bright, saturated hues (green, amber, orange, red) drawn at a close-up body opacity
 * of 0.38 to 0.50, rising with severity, so they read on dark asphalt while the lane markings
 * (outside the inset ribbon) stay visible. Zoomed out, the flow layer raises the body toward
 * `FLOW_FAR_BODY_ALPHA` (see `flowZoomEmphasis`). Their WCAG relative luminance strictly decreases
 * from Free-flowing to Congested, so the order survives red/green color-vision deficiencies; the
 * legend names every level in text and the band spacing differs per level (a non-color cue).
 */
export const DEFAULT_CONGESTION_RAMP: ColorRamp = Object.freeze({
  metric: 'occupancyPercent',
  levels: Object.freeze([
    { id: 'free', from: 0, color: '#6EF0A0', opacity: 0.38 },
    { id: 'moderate', from: 2, color: '#F5C542', opacity: 0.42 },
    { id: 'heavy', from: 10, color: '#FF8A3D', opacity: 0.46 },
    { id: 'congested', from: 25, color: '#FF4D5E', opacity: 0.5 },
  ] as const),
  noDataColor: '#9E9E9E',
  noDataOpacity: 0.12,
});
/**
 * Index of the level that holds `value`: the last level whose `from` is at or below it, and 0 for
 * a value below the first `from`. `undefined` for a missing or non-finite value (no data, 5.4).
 * Non-decreasing in `value`.
 */
export function levelForValue(r: ColorRamp, value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  let index = 0;
  for (let i = 1; i < r.levels.length; i += 1) {
    const level = r.levels[i];
    if (level !== undefined && value >= level.from) index = i;
  }
  return index;
}
/** `noDataColor` for `undefined` or a non-finite value (5.4); a breakpoint returns its level color exactly (5.7). */
export function colorForValue(r: ColorRamp, value: number | undefined): `#${string}` {
  const index = levelForValue(r, value);
  if (index === undefined) return r.noDataColor;
  return r.levels[index]?.color ?? r.noDataColor;
}
/** The line opacity of the level that holds `value`, or `noDataOpacity` for missing data. */
export function opacityForValue(r: ColorRamp, value: number | undefined): number {
  const index = levelForValue(r, value);
  if (index === undefined) return r.noDataOpacity;
  return r.levels[index]?.opacity ?? r.noDataOpacity;
}
/** WCAG relative luminance of a `#RRGGBB` color, in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const lin = (i: number): number => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
}
