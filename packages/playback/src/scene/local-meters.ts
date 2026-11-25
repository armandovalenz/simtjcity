// Local equirectangular meters around one origin (design "Local meters"). Used only inside the
// pure builders; every output is WGS84 `[longitude, latitude]` again, so no local x/y leaves the
// package (Requirement 4.5).
import { METERS_PER_DEGREE_LAT } from './constants.js';

export type Pos = readonly [number, number];

export interface LocalFrame {
  readonly lon0: number;
  readonly lat0: number;
  readonly metersPerDegLon: number;
  readonly metersPerDegLat: number;
}

export function localFrame(lon0: number, lat0: number): LocalFrame {
  return {
    lon0,
    lat0,
    metersPerDegLon: METERS_PER_DEGREE_LAT * Math.cos((lat0 * Math.PI) / 180),
    metersPerDegLat: METERS_PER_DEGREE_LAT,
  };
}

/** East, north in meters from the frame origin. */
export function toLocal(f: LocalFrame, p: Pos): readonly [number, number] {
  return [(p[0] - f.lon0) * f.metersPerDegLon, (p[1] - f.lat0) * f.metersPerDegLat];
}

export function toLngLat(f: LocalFrame, xy: readonly [number, number]): Pos {
  return [f.lon0 + xy[0] / f.metersPerDegLon, f.lat0 + xy[1] / f.metersPerDegLat];
}

/** Bearing of the segment `a` to `b`, degrees clockwise from north in [0, 360). */
export function segmentBearingDeg(a: Pos, b: Pos): number {
  const f = localFrame(a[0], a[1]);
  const [dx, dy] = toLocal(f, b);
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  const normalized = ((deg % 360) + 360) % 360;
  return normalized >= 360 ? 0 : normalized;
}

/** Length in meters of a polyline, measured in the frame of its first vertex. */
export function polylineLengthMeters(line: readonly Pos[]): number {
  const first = line[0];
  if (first === undefined) return 0;
  const f = localFrame(first[0], first[1]);
  let total = 0;
  let prev = toLocal(f, first);
  for (let i = 1; i < line.length; i += 1) {
    const cur = toLocal(f, line[i] as Pos);
    total += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    prev = cur;
  }
  return total;
}
