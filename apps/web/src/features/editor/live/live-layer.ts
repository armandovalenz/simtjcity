// Owns the live points source and layers on a MapPort. `setPoints` only calls `setData`; the source,
// the icons and the layers are added once and again after a style reload, so the map is never
// re-created. With `timing`, positions and headings are interpolated per animation frame until the
// sample interval is over; `prefers-reduced-motion` turns that off.
import type { MapPort } from '../map/map-port';
import { interpolatePoints, interpolationFraction, type LiveTiming } from './live-interpolation';
import { registerLiveIcons } from './live-icons';
import {
  EMPTY_LIVE,
  LIVE_ICON_LAYER,
  LIVE_LAYER,
  LIVE_PROMOTE_ID,
  LIVE_SRC,
  livePointsIconLayer,
  livePointsLayer,
  livePointsSourceData,
  type LivePoints,
  type LiveSourceData,
} from './live-points';

export interface LiveLayerOptions {
  readonly now?: () => number;
  readonly requestFrame?: (cb: () => void) => number;
  readonly cancelFrame?: (handle: number) => void;
  readonly reducedMotion?: () => boolean;
}
export interface LiveLayer {
  setPoints(points: LivePoints | undefined, timing?: LiveTiming): void;
  dispose(): void;
}

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createLiveLayer(map: MapPort, options: LiveLayerOptions = {}): LiveLayer {
  const now = options.now ?? ((): number => Date.now());
  const request = options.requestFrame ?? ((cb) => requestAnimationFrame(cb));
  const cancel =
    options.cancelFrame ??
    ((h) => {
      cancelAnimationFrame(h);
    });
  const reduced = options.reducedMotion ?? prefersReducedMotion;
  let data: LiveSourceData = EMPTY_LIVE;
  let base: LiveSourceData = EMPTY_LIVE;
  let timing: LiveTiming | undefined;
  let frame: number | undefined;
  let disposed = false;

  function install(): void {
    registerLiveIcons(map);
    if (map.getSource(LIVE_SRC) === undefined) {
      map.addSource(LIVE_SRC, { type: 'geojson', data, promoteId: LIVE_PROMOTE_ID });
    }
    // No `beforeId`: the layers go on top of the roads (and the basemap labels).
    if (map.getLayer(LIVE_ICON_LAYER) === undefined) map.addLayer(livePointsIconLayer());
    if (map.getLayer(LIVE_LAYER) === undefined) map.addLayer(livePointsLayer());
  }
  const onStyleLoad = (): void => {
    if (!disposed) install();
  };
  map.on('style.load', onStyleLoad);
  install();

  function stop(): void {
    if (frame !== undefined) cancel(frame);
    frame = undefined;
  }
  /** Writes the data for the current time; returns whether more frames are needed. */
  function paint(): boolean {
    const active = timing !== undefined && !reduced() ? timing : undefined;
    const f = active === undefined ? 1 : interpolationFraction(now(), active);
    data = active === undefined ? base : interpolatePoints(base, f);
    map.getSource(LIVE_SRC)?.setData(data);
    return active !== undefined && f < 1;
  }
  function tick(): void {
    frame = undefined;
    if (disposed) return;
    if (paint()) frame = request(tick);
  }

  return {
    setPoints(points, nextTiming) {
      stop();
      base = livePointsSourceData(points);
      timing = nextTiming;
      if (paint()) frame = request(tick);
    },
    dispose() {
      disposed = true;
      stop();
      map.off('style.load', onStyleLoad);
      if (map.getLayer(LIVE_LAYER) !== undefined) map.removeLayer(LIVE_LAYER);
      if (map.getLayer(LIVE_ICON_LAYER) !== undefined) map.removeLayer(LIVE_ICON_LAYER);
      if (map.getSource(LIVE_SRC) !== undefined) map.removeSource(LIVE_SRC);
    },
  };
}
