// Test helpers for the bridge model: build tile-like features from plane metres around Zona Río.
import { localFrame, toLngLat, type XY } from './bridge-geo';
import type { RawBridgeFeature } from './bridge-chains';

export const FRAME = localFrame(-117.015, 32.525);

export function lngLatLine(xy: readonly XY[]): [number, number][] {
  return xy.map((p) => toLngLat(FRAME, p));
}

export function bridgeFeature(
  xy: readonly XY[],
  props: Record<string, unknown> = {},
  tile?: { z: number; x: number; y: number },
): RawBridgeFeature {
  return {
    geometry: { type: 'LineString', coordinates: lngLatLine(xy) },
    properties: { brunnel: 'bridge', class: 'primary', layer: 1, oneway: 1, ...props },
    ...(tile === undefined ? {} : { tile }),
  };
}

/** Slippy tile containing a WGS84 point at zoom z. */
export function tileOf(lng: number, lat: number, z: number): { z: number; x: number; y: number } {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { z, x, y };
}
