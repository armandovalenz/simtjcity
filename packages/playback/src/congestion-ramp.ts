// Congestion color ramp (Requirement 5, P1; per-edge data is the EdgeMetrics document of the
// result manifest, X-02). The function that colors an edge is the function that draws it:
// the Congestion_Layer writes `colorForValue` into the roads GeoJSON (5.6).

export interface ColorStop {
  /** Strictly increasing across a ramp. */
  value: number;
  color: `#${string}`;
}
export interface ColorRamp {
  metric: string;
  /** At least 2 stops. */
  stops: readonly ColorStop[];
  noDataColor: '#9E9E9E';
}

/**
 * Viridis sequential scale on `occupancyPercent`, a WHOLE-RUN average per edge, not a peak.
 * Breakpoints are hypotheses (A-12), set after measuring the real baseline: of 645 edges the
 * median is 0.04 %, the 95th percentile 0.86 %, the 99th 6.77 % and the maximum 37.54 %. The first
 * hypothesis (0, 10, 25, 50, 75) painted 99 % of those edges within one segment of yellow.
 */
export const DEFAULT_CONGESTION_RAMP: ColorRamp = Object.freeze({
  metric: 'occupancyPercent',
  stops: Object.freeze([
    { value: 0, color: '#FDE725' },
    { value: 0.5, color: '#5EC962' },
    { value: 2, color: '#21918C' },
    { value: 10, color: '#3B528B' },
    { value: 30, color: '#440154' },
  ] as const),
  noDataColor: '#9E9E9E',
});

/**
 * Position of `value` on the ramp in stop-index units: clamped to [0, n−1] and
 * linear inside each segment. Non-decreasing in `value`.
 */
export function rampPosition(r: ColorRamp, value: number): number {
  const stops = r.stops;
  const last = stops.length - 1;
  const first = stops[0];
  const end = stops[last];
  if (first === undefined || end === undefined || Number.isNaN(value)) return 0;
  if (value <= first.value) return 0;
  if (value >= end.value) return last;
  for (let i = 0; i < last; i += 1) {
    const a = stops[i] as ColorStop;
    const b = stops[i + 1] as ColorStop;
    if (value <= b.value) {
      if (value === b.value) return i + 1;
      return i + (value - a.value) / (b.value - a.value);
    }
  }
  return last;
}

function channels(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

const hex2 = (n: number): string => Math.round(n).toString(16).padStart(2, '0').toUpperCase();

/** `noDataColor` for `undefined` or a non-finite value (5.4); a breakpoint returns its stop color exactly (5.7). */
export function colorForValue(r: ColorRamp, value: number | undefined): `#${string}` {
  if (value === undefined || !Number.isFinite(value)) return r.noDataColor;
  const p = rampPosition(r, value);
  const i = Math.floor(p);
  const lower = r.stops[i];
  if (lower === undefined) return r.noDataColor;
  const f = p - i;
  const upper = r.stops[i + 1];
  if (f === 0 || upper === undefined) return lower.color;
  const [r0, g0, b0] = channels(lower.color);
  const [r1, g1, b1] = channels(upper.color);
  return `#${hex2(r0 + f * (r1 - r0))}${hex2(g0 + f * (g1 - g0))}${hex2(b0 + f * (b1 - b0))}`;
}
