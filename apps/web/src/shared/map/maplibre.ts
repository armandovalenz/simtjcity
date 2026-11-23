// The only file that imports `maplibre-gl` (Requirement 8.1; MapLibre v6, >= 6.13.0).
// v6 is ESM-only with no default export, so only named imports are used. Under a bundler the
// worker must be given explicitly, once, before any Map is created.
import {
  Map as MlMap,
  setWorkerUrl,
  type FilterSpecification,
  type GeoJSONSourceSpecification,
  type LayerSpecification,
  type MapOptions,
  type RequestParameters,
  type ResourceType,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);

export type {
  MlMap,
  MapOptions,
  RequestParameters,
  ResourceType,
  FilterSpecification,
  GeoJSONSourceSpecification,
  LayerSpecification,
};

export function createMap(options: MapOptions): MlMap {
  return new MlMap(options);
}

/** True when the browser can create a WebGL2 context (8.6). */
export function hasWebGl2(): boolean {
  try {
    return document.createElement('canvas').getContext('webgl2') !== null;
  } catch {
    return false;
  }
}
