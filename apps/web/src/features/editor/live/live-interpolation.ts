// Pure interpolation between the previous and the current telemetry sample of each vehicle.
import type { LivePoint, LivePoints } from './live-points';

export interface LiveTiming {
  /** `Date.now()`-style clock value (same clock as the `now` the layer is given) of the sample. */
  readonly sampleReceivedAtMs: number;
  readonly sampleIntervalMs: number;
}

/** Progress through the sample interval, clamped to [0, 1]. A non-positive interval is 1. */
export function interpolationFraction(nowMs: number, timing: LiveTiming): number {
  if (!(timing.sampleIntervalMs > 0)) return 1;
  const f = (nowMs - timing.sampleReceivedAtMs) / timing.sampleIntervalMs;
  return Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : 1;
}

/** Heading in [0, 360) that moves from `from` to `to` along the shorter arc. */
export function lerpHeading(from: number, to: number, f: number): number {
  if (f <= 0) return from;
  if (f >= 1) return to;
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return norm(from + delta * f);
}

const norm = (deg: number): number => ((deg % 360) + 360) % 360;
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** One feature moved to fraction `f` of the way from its previous sample to its current one. */
export function interpolatePoint(feature: LivePoint, f: number): LivePoint {
  const p = feature.properties;
  const prevLon = num(p?.['prevLon']);
  const prevLat = num(p?.['prevLat']);
  const lon = feature.geometry.coordinates[0];
  const lat = feature.geometry.coordinates[1];
  if (
    p === null ||
    prevLon === undefined ||
    prevLat === undefined ||
    lon === undefined ||
    lat === undefined
  ) {
    return feature;
  }
  const heading = num(p['headingDeg']);
  const prevHeading = num(p['prevHeadingDeg']) ?? heading;
  const at =
    f <= 0
      ? [prevLon, prevLat]
      : f >= 1
        ? [lon, lat]
        : [prevLon + (lon - prevLon) * f, prevLat + (lat - prevLat) * f];
  return {
    ...feature,
    geometry: { type: 'Point', coordinates: at },
    properties:
      heading === undefined || prevHeading === undefined
        ? p
        : { ...p, headingDeg: lerpHeading(prevHeading, heading, f) },
  };
}

export function interpolatePoints(points: LivePoints, f: number): LivePoints {
  return {
    type: 'FeatureCollection',
    features: points.features.map((x) => interpolatePoint(x, f)),
  };
}
