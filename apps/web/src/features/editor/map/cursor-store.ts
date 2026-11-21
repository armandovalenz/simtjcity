// The map cursor position for the status bar. The status bar lives outside the Map_Provider, so
// the overlay publishes the pointer here. A tiny external store: no state in the reducer, since
// the cursor never touches the patch set.
import { useSyncExternalStore } from 'react';

export interface CursorPosition {
  readonly lng: number;
  readonly lat: number;
}
let current: CursorPosition | null = null;
const listeners = new Set<() => void>();

/** Rounded to five decimals (about 1 m) so a pointer at rest does not re-render the bar. */
export function setCursor(next: CursorPosition | null): void {
  const rounded =
    next === null
      ? null
      : { lng: Math.round(next.lng * 1e5) / 1e5, lat: Math.round(next.lat * 1e5) / 1e5 };
  if (rounded?.lng === current?.lng && rounded?.lat === current?.lat) return;
  current = rounded;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useCursor(): CursorPosition | null {
  return useSyncExternalStore(subscribe, () => current);
}
/** WGS84 as "32.53123°N" and "117.01234°W", the hemisphere letter instead of a sign. */
export function formatCursor(position: CursorPosition): { lat: string; lon: string } {
  const lat = `${Math.abs(position.lat).toFixed(5)}°${position.lat >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(position.lng).toFixed(5)}°${position.lng >= 0 ? 'E' : 'W'}`;
  return { lat, lon };
}
/** Pure: a "round" scale length in meters that fits in about `maxPixels` at this zoom and latitude. */
export function scaleBar(
  zoom: number,
  latitude: number,
  maxPixels = 120,
): { meters: number; pixels: number } {
  const metersPerPixel = (156_543.03392 * Math.cos((latitude * Math.PI) / 180)) / Math.pow(2, zoom);
  const maxMeters = metersPerPixel * maxPixels;
  const exponent = Math.floor(Math.log10(maxMeters));
  const base = Math.pow(10, exponent);
  const meters = [5, 2, 1].map((m) => m * base).find((m) => m <= maxMeters) ?? base;
  return { meters, pixels: meters / metersPerPixel };
}
