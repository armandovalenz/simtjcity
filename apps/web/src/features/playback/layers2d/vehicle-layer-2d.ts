// Vehicle_Layer_2D (Requirements 16, 17, 20). One GeoJSON source and two layers on the editor's map:
// a symbol layer (SDF icons, rotated by heading) above `ICON_MIN_ZOOM` and a circle layer below it.
// MapLibre hides a layer outside its zoom range, so exactly one is visible at any zoom with no zoom
// listener of ours (17.8). Positions come from the Interpolator at the clock time, never from frame
// time (16.4); the layer imports no Three.js and opens no second WebGL context (16.2).
import {
  buildReplayFeatures,
  ICON_CLASSES,
  selectShownVehicles,
  type IconClass,
  type ReplayPointFeature,
  type VehicleState,
} from '@simtj/playback';
import {
  CIRCLE_RADIUS_STOPS,
  ICON_CLASS_COLORS,
  ICON_MIN_ZOOM,
  ICON_SIZE_STOPS,
  STATS_INTERVAL_MS,
} from './constants-2d';
import { ICON_IMAGE_PREFIX, LAYER_IDS_2D } from './layer-ids-2d';
import { registerVehicleIcons, removeVehicleIcons, type IconMap } from './vehicle-icons';

/** The structural subset of the maplibre-gl `Map` this layer uses; faked in tests. */
export interface Vehicle2DMap extends IconMap {
  addSource(id: string, spec: unknown): unknown;
  getSource(id: string): unknown;
  removeSource(id: string): unknown;
  addLayer(spec: unknown, beforeId?: string): unknown;
  getLayer(id: string): unknown;
  removeLayer(id: string): unknown;
  on(type: 'style.load' | 'styleimagemissing', listener: (e: unknown) => void): unknown;
  off(type: 'style.load' | 'styleimagemissing', listener: (e: unknown) => void): unknown;
}

export interface ReplayStats {
  /** Vehicles drawn after any shown limit. */
  shown: number;
  /** Vehicles sampled at the clock time. */
  total: number;
  /** Drawn vehicles per icon class; every class is present. */
  counts: ReadonlyMap<IconClass, number>;
}

export interface VehicleLayer2DOptions {
  map: Vehicle2DMap;
  /** The Interpolator: fills `out` and returns the vehicle count at `t`. */
  sample: (t: number, out: VehicleState[]) => number;
  /** Changes when the track window changes, so an unchanged time still redraws (16.5). */
  version?: () => number;
  /** At most 4 calls per second (16.5). */
  onStats?: (s: ReplayStats) => void;
  onError: (e: unknown) => void;
  /** Duration of each redraw (interpolate, build features, `setData`), for the benchmark (20.2). */
  onUpdateMs?: (ms: number) => void;
  /** Injected clock for the stats rate limit. */
  nowMs?: () => number;
}

export interface VehicleLayer2D {
  /** Skips when the time, the window version and the limit are unchanged (16.5). */
  update(timeSeconds: number): void;
  /** Same stable-subset rule as the 3D layer (20.4); `null` shows all. */
  setShownLimit(n: number | null): void;
  /** The latest stats, never throttled. */
  getStats: () => ReplayStats;
  /** Removes every source, layer, listener and image this layer added (16.13). */
  dispose(): void;
}

const EMPTY = { type: 'FeatureCollection', features: [] as ReplayPointFeature[] };

const flat = (stops: readonly (readonly [number, number])[]): number[] =>
  stops.flatMap(([zoom, value]) => [zoom, value]);

const colorMatch = (): unknown[] => [
  'match',
  ['get', 'iconClass'],
  ...ICON_CLASSES.filter((c) => c !== 'generic').flatMap((c) => [c, ICON_CLASS_COLORS[c]]),
  ICON_CLASS_COLORS.generic,
];

export function emptyStats(): ReplayStats {
  return { shown: 0, total: 0, counts: new Map(ICON_CLASSES.map((c) => [c, 0])) };
}

export function createVehicleLayer2D(o: VehicleLayer2DOptions): VehicleLayer2D {
  const { map } = o;
  const nowMs = o.nowMs ?? ((): number => performance.now());
  const added: { source: boolean; layers: string[] } = { source: false, layers: [] };
  let iconIds: string[] = [];
  let disposed = false;

  // Source and layers go on top: the editor renders this layer's component after its own overlay.
  map.addSource(LAYER_IDS_2D.source, { type: 'geojson', data: EMPTY });
  added.source = true;
  map.addLayer({
    id: LAYER_IDS_2D.icons,
    type: 'symbol',
    source: LAYER_IDS_2D.source,
    minzoom: ICON_MIN_ZOOM,
    layout: {
      'icon-image': ['concat', ICON_IMAGE_PREFIX, ['get', 'iconClass']],
      'icon-rotate': ['get', 'headingDeg'],
      'icon-rotation-alignment': 'map',
      'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], ...flat(ICON_SIZE_STOPS)],
    },
    paint: {
      'icon-color': colorMatch(),
      // A thin halo keeps the icon legible over the dark lane asphalt (maplibre-cartography).
      'icon-halo-color': '#FFFFFF',
      'icon-halo-width': 1,
    },
  });
  added.layers.push(LAYER_IDS_2D.icons);
  map.addLayer({
    id: LAYER_IDS_2D.circles,
    type: 'circle',
    source: LAYER_IDS_2D.source,
    maxzoom: ICON_MIN_ZOOM,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], ...flat(CIRCLE_RADIUS_STOPS)],
      'circle-color': colorMatch(),
      'circle-stroke-width': 1,
      'circle-stroke-color': '#FFFFFF',
    },
  });
  added.layers.push(LAYER_IDS_2D.circles);

  iconIds = registerVehicleIcons(map);
  // A style change drops images: put back only what is missing (17.9).
  const reRegister = (): void => {
    if (disposed) return;
    try {
      const again = registerVehicleIcons(map);
      for (const id of again) if (!iconIds.includes(id)) iconIds.push(id);
    } catch (e) {
      o.onError(e);
    }
  };
  map.on('style.load', reRegister);
  map.on('styleimagemissing', reRegister);

  const scratch: VehicleState[] = [];
  let lastT = Number.NaN;
  let lastVersion = Number.NaN;
  let lastLimit: number | null | undefined;
  let limit: number | null = null;
  let stats = emptyStats();
  let lastStatsAt = Number.NEGATIVE_INFINITY;

  return {
    update(t) {
      if (disposed) return;
      const version = o.version?.() ?? 0;
      if (t === lastT && version === lastVersion && limit === lastLimit) return;
      lastT = t;
      lastVersion = version;
      lastLimit = limit;
      const startedAt = o.onUpdateMs === undefined ? 0 : nowMs();
      try {
        const n = o.sample(t, scratch);
        const states = n === scratch.length ? scratch : scratch.slice(0, n);
        let features = buildReplayFeatures(states);
        if (limit !== null && limit < n) {
          const keep = selectShownVehicles(
            states.map((s) => s.vehicleId),
            limit,
          );
          features = features.filter((f) => keep.has(f.properties.vehicleId));
        }
        const source = map.getSource(LAYER_IDS_2D.source) as
          { setData(d: unknown): unknown } | undefined;
        source?.setData({ type: 'FeatureCollection', features });
        const counts = new Map<IconClass, number>(ICON_CLASSES.map((c) => [c, 0]));
        for (const f of features) {
          counts.set(f.properties.iconClass, (counts.get(f.properties.iconClass) as number) + 1);
        }
        stats = { shown: features.length, total: n, counts };
        o.onUpdateMs?.(nowMs() - startedAt);
        const now = nowMs();
        if (o.onStats !== undefined && now - lastStatsAt >= STATS_INTERVAL_MS) {
          lastStatsAt = now;
          o.onStats(stats);
        }
      } catch (e) {
        o.onError(e);
      }
    },
    setShownLimit(n) {
      limit = n === null ? null : Math.max(0, Math.floor(n));
    },
    getStats: () => stats,
    dispose() {
      if (disposed) return;
      disposed = true;
      map.off('style.load', reRegister);
      map.off('styleimagemissing', reRegister);
      // A real map removed by its provider before this cleanup has no style left: `getLayer` and
      // `hasImage` throw then, and there is nothing to remove, so that is not an error.
      try {
        for (const id of added.layers) if (map.getLayer(id) !== undefined) map.removeLayer(id);
        if (added.source && map.getSource(LAYER_IDS_2D.source) !== undefined) {
          map.removeSource(LAYER_IDS_2D.source);
        }
        removeVehicleIcons(map, iconIds);
      } catch {
        // map already removed
      }
    },
  };
}
