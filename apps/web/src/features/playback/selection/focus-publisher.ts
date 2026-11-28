// Map focus for the Helper (DC-53): where the user is looking, as the contract's `HelperMapFocus`.
// Read from the camera on `moveend` only, never per frame, and published at most once per
// `FOCUS_MIN_INTERVAL_MS`: a move that ends inside the interval is published when the interval
// ends (trailing edge), so the last view always arrives. A view the contract rejects (a pitched 3D
// view whose bounds exceed the allowed span) is published without `bounds`; one that is still
// invalid is dropped, never repaired by guessing.
import {
  HelperMapFocusSchema,
  MAX_HELPER_FOCUS_BEARING,
  MAX_HELPER_FOCUS_PITCH,
  MAX_HELPER_FOCUS_ZOOM,
  type HelperMapFocus,
} from '@simtj/contracts';

export const FOCUS_MIN_INTERVAL_MS = 1000;

export interface FocusMap {
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
  getBounds(): { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
  on(type: 'moveend', fn: () => void): unknown;
  off(type: 'moveend', fn: () => void): unknown;
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));
const round = (n: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** The camera as a `HelperMapFocus`, or `null` when no valid focus can be built. Pure over the reader. */
export function readFocus(map: Omit<FocusMap, 'on' | 'off'>): HelperMapFocus | null {
  const c = map.getCenter();
  const base = {
    center: [round(c.lng, 6), round(c.lat, 6)] as [number, number],
    zoom: round(clamp(map.getZoom(), 0, MAX_HELPER_FOCUS_ZOOM), 2),
    // MapLibre reports -180..180; the contract wants 0..360.
    bearing: round(((map.getBearing() % 360) + 360) % 360, 1) % MAX_HELPER_FOCUS_BEARING,
    pitch: round(clamp(map.getPitch(), 0, MAX_HELPER_FOCUS_PITCH), 1),
  };
  const b = map.getBounds();
  const withBounds = {
    ...base,
    bounds: [
      round(b.getWest(), 6),
      round(b.getSouth(), 6),
      round(b.getEast(), 6),
      round(b.getNorth(), 6),
    ] as [number, number, number, number],
  };
  const a = HelperMapFocusSchema.safeParse(withBounds);
  if (a.success) return a.data;
  const b2 = HelperMapFocusSchema.safeParse(base);
  return b2.success ? b2.data : null;
}

export interface FocusPublisherDeps {
  map: FocusMap;
  nowMs: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  publish: (focus: HelperMapFocus | null) => void;
  minIntervalMs?: number;
}

/** Publishes once now, then on `moveend` at most once per interval. Returns the unsubscribe. */
export function startFocusPublisher(d: FocusPublisherDeps): () => void {
  const interval = d.minIntervalMs ?? FOCUS_MIN_INTERVAL_MS;
  let last = Number.NEGATIVE_INFINITY;
  let timer: unknown = null;
  let stopped = false;
  const publishNow = (): void => {
    timer = null;
    if (stopped) return;
    last = d.nowMs();
    d.publish(readFocus(d.map));
  };
  const onMoveEnd = (): void => {
    if (stopped || timer !== null) return;
    const wait = last + interval - d.nowMs();
    if (wait <= 0) publishNow();
    else timer = d.setTimer(publishNow, wait);
  };
  d.map.on('moveend', onMoveEnd);
  publishNow();
  return () => {
    stopped = true;
    if (timer !== null) d.clearTimer(timer);
    timer = null;
    d.map.off('moveend', onMoveEnd);
  };
}
