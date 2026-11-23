// Telemetry_Layer (Requirements 7.3 to 7.5, 13.4). A flat ringed dot per sampled vehicle, distinct
// from every vehicle mesh in shape and color. No Three.js object is created for telemetry. It exists
// only while the view model includes `telemetry`, and its data is cleared when it is removed.
import type { TelemetryDot } from '@simtj/playback';
import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';
import { LAYER_IDS } from './layer-ids';
import { tolerateRemovedMap } from './map-removed';

export const TELEMETRY_SOURCE_ID = 'simtj-pb-telemetry';

const DEFAULT_STROKE = '#C2185B';
const STROKE_PALETTE = ['#C2185B', '#1565C0', '#2E7D32', '#EF6C00', '#6A1B9A', '#00838F'];
/** Ring color by `vehicleType` (DC-45); fill stays white so a dot never reads as a vehicle mesh. */
export const TELEMETRY_STROKE_COLOR: unknown = [
  'match',
  ['get', 'vehicleType'],
  ...RENDERED_VEHICLE_TYPES.flatMap((t, i) => [t, STROKE_PALETTE[i % STROKE_PALETTE.length]]),
  DEFAULT_STROKE,
];

export interface TelemetryMap {
  getSource(id: string): unknown;
  addSource(id: string, source: unknown): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
}

interface GeoJsonLike {
  setData(data: unknown): unknown;
}

export interface TelemetryLayer {
  setDots(dots: readonly TelemetryDot[]): void;
  /** Removes the layer and clears its data. */
  remove(): void;
}

export function dotsToGeoJson(dots: readonly TelemetryDot[]): unknown {
  return {
    type: 'FeatureCollection',
    features: dots.map((d) => ({
      type: 'Feature',
      id: d.vehicleId,
      properties: { vehicleId: d.vehicleId, vehicleType: d.vehicleType ?? '' },
      geometry: { type: 'Point', coordinates: [d.position[0], d.position[1]] },
    })),
  };
}

export function mountTelemetryLayer(map: TelemetryMap, beforeId?: string): TelemetryLayer {
  if (map.getSource(TELEMETRY_SOURCE_ID) === undefined) {
    map.addSource(TELEMETRY_SOURCE_ID, { type: 'geojson', data: dotsToGeoJson([]) });
  }
  if (map.getLayer(LAYER_IDS.telemetry) === undefined) {
    map.addLayer(
      {
        id: LAYER_IDS.telemetry,
        type: 'circle',
        source: TELEMETRY_SOURCE_ID,
        paint: {
          'circle-radius': 5,
          'circle-color': '#FFFFFF',
          'circle-stroke-width': 2,
          'circle-stroke-color': TELEMETRY_STROKE_COLOR,
        },
      },
      beforeId !== undefined && map.getLayer(beforeId) !== undefined ? beforeId : undefined,
    );
  }
  const source = (): GeoJsonLike | undefined =>
    map.getSource(TELEMETRY_SOURCE_ID) as GeoJsonLike | undefined;
  return {
    setDots(dots) {
      source()?.setData(dotsToGeoJson(dots));
    },
    remove() {
      tolerateRemovedMap(() => {
        source()?.setData(dotsToGeoJson([]));
        if (map.getLayer(LAYER_IDS.telemetry) !== undefined) map.removeLayer(LAYER_IDS.telemetry);
        if (map.getSource(TELEMETRY_SOURCE_ID) !== undefined) {
          map.removeSource(TELEMETRY_SOURCE_ID);
        }
      });
    },
  };
}
