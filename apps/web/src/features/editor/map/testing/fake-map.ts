// FakeMap: a MapPort for jsdom. It records sources, layers (with their `beforeId`), feature state
// and images, and `addImage` throws on an existing ID, like MapLibre does.
import type { GeoJsonSourceSpec, ImageOptions, LayerSpec, LngLat, MapPort } from '../map-port';

type Handler = (event: never) => void;

export interface FakeMap extends MapPort {
  readonly sources: Map<string, { spec: GeoJsonSourceSpec; data: unknown; setDataCalls: number }>;
  readonly layers: Array<{ spec: LayerSpec; beforeId: string | undefined }>;
  readonly images: Map<string, { options: ImageOptions | undefined }>;
  readonly featureState: Map<string, Record<string, boolean>>;
  readonly handlers: Map<string, Set<Handler>>;
  readonly fits: Array<readonly [LngLat, LngLat]>;
  readonly eases: Array<{ center: LngLat }>;
  readonly jumps: Array<{ center: LngLat; zoom: number }>;
  readonly dragPanEnabled: { value: boolean };
  emit(type: string, event?: unknown): void;
}

export function createFakeMap(
  basemapLayers: ReadonlyArray<{ id: string; type: string }> = [
    { id: 'background', type: 'background' },
    { id: 'roads-base', type: 'line' },
    { id: 'place-labels', type: 'symbol' },
  ],
): FakeMap {
  const sources: FakeMap['sources'] = new Map();
  const layers: FakeMap['layers'] = [];
  const images: FakeMap['images'] = new Map();
  const featureState: FakeMap['featureState'] = new Map();
  const handlers: FakeMap['handlers'] = new Map();
  const fits: Array<readonly [LngLat, LngLat]> = [];
  const eases: Array<{ center: LngLat }> = [];
  const jumps: Array<{ center: LngLat; zoom: number }> = [];
  const dragPanEnabled = { value: true };
  const container = document.createElement('div');
  let camera = { lng: -117, lat: 32.5, zoom: 12, bearing: 0, pitch: 0 };
  const base = basemapLayers.map((l) => ({ id: l.id, type: l.type }));

  return {
    sources,
    layers,
    images,
    featureState,
    handlers,
    fits,
    eases,
    jumps,
    addSource(id, spec) {
      if (sources.has(id)) throw new Error(`Source "${id}" already exists.`);
      sources.set(id, { spec, data: spec.data, setDataCalls: 0 });
    },
    getSource(id) {
      const entry = sources.get(id);
      if (entry === undefined) return undefined;
      return {
        setData(data) {
          entry.data = data;
          entry.setDataCalls += 1;
        },
      };
    },
    addLayer(spec, beforeId) {
      if (layers.some((l) => l.spec.id === spec.id))
        throw new Error(`Layer "${spec.id}" already exists.`);
      if (!sources.has(spec.source)) throw new Error(`Source "${spec.source}" not found.`);
      layers.push({ spec, beforeId });
    },
    getLayer(id) {
      return layers.find((l) => l.spec.id === id)?.spec;
    },
    removeLayer(id) {
      const at = layers.findIndex((l) => l.spec.id === id);
      if (at >= 0) layers.splice(at, 1);
    },
    removeSource(id) {
      if (layers.some((l) => l.spec.source === id)) throw new Error(`Source "${id}" is in use.`);
      sources.delete(id);
    },
    getStyle() {
      return { layers: [...base, ...layers.map((l) => ({ id: l.spec.id, type: l.spec.type }))] };
    },
    setFeatureState(feature, state) {
      const key = `${feature.source}|${feature.id}`;
      featureState.set(key, { ...featureState.get(key), ...state });
    },
    removeFeatureState(feature, key) {
      const k = `${feature.source}|${feature.id ?? ''}`;
      if (key === undefined) {
        featureState.delete(k);
        return;
      }
      const current = featureState.get(k);
      if (current !== undefined) {
        featureState.set(
          k,
          Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)),
        );
      }
    },
    setLayoutProperty(layerId, name, value) {
      const at = layers.findIndex((l) => l.spec.id === layerId);
      const entry = layers[at];
      if (entry === undefined) throw new Error(`Layer "${layerId}" not found.`);
      layers[at] = {
        ...entry,
        spec: { ...entry.spec, layout: { ...entry.spec.layout, [name]: value } },
      };
    },
    setPaintProperty(layerId, name, value) {
      const at = layers.findIndex((l) => l.spec.id === layerId);
      const entry = layers[at];
      if (entry === undefined) throw new Error(`Layer "${layerId}" not found.`);
      layers[at] = {
        ...entry,
        spec: { ...entry.spec, paint: { ...entry.spec.paint, [name]: value } },
      };
    },
    hasImage: (id) => images.has(id),
    addImage(id, _image, options) {
      if (images.has(id)) throw new Error(`An image named "${id}" already exists.`);
      images.set(id, { options });
    },
    on(type, fn) {
      const set = handlers.get(type) ?? new Set<Handler>();
      set.add(fn);
      handlers.set(type, set);
    },
    off(type, fn) {
      handlers.get(type)?.delete(fn);
    },
    fitBounds(bounds) {
      fits.push(bounds);
    },
    easeTo(options) {
      eases.push(options);
      camera = { ...camera, lng: options.center[0], lat: options.center[1] };
    },
    jumpTo(options) {
      jumps.push({ center: options.center, zoom: options.zoom });
      camera = {
        lng: options.center[0],
        lat: options.center[1],
        zoom: options.zoom,
        bearing: options.bearing,
        pitch: options.pitch,
      };
    },
    getCenter: () => ({ lng: camera.lng, lat: camera.lat }),
    getZoom: () => camera.zoom,
    getBearing: () => camera.bearing,
    getPitch: () => camera.pitch,
    getCanvasContainer: () => container,
    // 100000 px per degree, so tests place a pointer a known pixel distance from a vertex.
    project(lngLat) {
      return { x: lngLat[0] * 100000, y: -lngLat[1] * 100000 };
    },
    dragPan: {
      enable() {
        dragPanEnabled.value = true;
      },
      disable() {
        dragPanEnabled.value = false;
      },
    },
    dragPanEnabled,
    emit(type, event) {
      for (const fn of handlers.get(type) ?? []) (fn as (e: unknown) => void)(event);
    },
  };
}
