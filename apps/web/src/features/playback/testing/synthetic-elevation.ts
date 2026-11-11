// The SYNTHETIC elevation surface shared by the browser tests and the benchmark (test use only): a
// smooth slope, not a measurement of Tijuana's terrain. Pure, no browser or node import.

/** Synthetic elevation in metres above sea level at `[longitude, latitude]`. */
export function syntheticElevation(lon: number, lat: number): number {
  return 100 + 8000 * (lat - 32.52) + 6000 * (lon + 117.02);
}

/** Web Mercator tile-space position (fractional `x`, `y` at zoom `z`) to `[longitude, latitude]`. */
export function tileToLngLat(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [lon, lat];
}

/** Mapbox Terrain-RGB bytes for an elevation: elevation = -10000 + (R * 65536 + G * 256 + B) * 0.1. */
export function encodeTerrainRgb(elevationMeters: number): [number, number, number] {
  const value = Math.round((elevationMeters + 10_000) * 10);
  return [Math.floor(value / 65_536) % 256, Math.floor(value / 256) % 256, value % 256];
}
