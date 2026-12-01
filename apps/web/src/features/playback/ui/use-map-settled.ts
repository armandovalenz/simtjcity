// Whether the map still has style, tile, terrain or building data in flight. `map.loaded()` is the
// truth (true once the style and every source's tiles are loaded); the map events only say when to
// ask again. `idle` is not used as the signal: a custom layer that repaints each frame never lets
// the map go idle. While busy the map is also re-read on a slow poll, so a missed event cannot
// leave the chip up. A map without `loaded()` (a test double) counts as settled.
import { useEffect, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';

export const MAP_SETTLE_POLL_MS = 500;

const EVENTS = [
  'load',
  'idle',
  'dataloading',
  'sourcedata',
  'styledata',
  'style.load',
  'data',
  'error',
] as const;

type SettleMap = Pick<MlMap, 'on' | 'off'> & { loaded?: () => boolean };

function isBusy(map: SettleMap | null): boolean {
  if (map === null || typeof map.loaded !== 'function') return false;
  try {
    return !map.loaded();
  } catch {
    // A removed map throws; it has nothing in flight.
    return false;
  }
}

/** `true` while the map is not settled; `false` with no map. */
export function useMapBusy(map: MlMap | null): boolean {
  const [busy, setBusy] = useState(() => isBusy(map));
  useEffect(() => {
    const m = map as SettleMap | null;
    const read = (): void => {
      const next = isBusy(m);
      setBusy((prev) => (prev === next ? prev : next));
    };
    read();
    if (m === null) return undefined;
    for (const e of EVENTS) m.on(e as 'load', read);
    const poll = setInterval(read, MAP_SETTLE_POLL_MS);
    return () => {
      clearInterval(poll);
      try {
        for (const e of EVENTS) m.off(e as 'load', read);
      } catch {
        // The map was removed first.
      }
    };
  }, [map]);
  return busy;
}
