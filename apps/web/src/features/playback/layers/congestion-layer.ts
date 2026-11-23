// Congestion_Layer (Requirement 5, P1). Mounted only when the Results_Response provides
// contract-validated per-edge metrics (`EdgeMetrics`, X-02): until `simulation-agent` produces and
// presigns them, `edgeMetrics` is `null` and the toggle stays disabled (5.5). The color of an edge
// is `colorForValue(ramp, value)` written into a `color` property of the roads GeoJSON (and its
// opacity into `opacity`), and the paint reads `['get', 'color']`, so the tested function is the
// function that draws (5.6, PB-10). The overlay is thin and semi-transparent, like the traffic
// layer of a navigation app, and static per run: no animation, no per-frame work (Requirement 28).
import type { ContractOf } from '@simtj/contracts';
import {
  colorForValue,
  DEFAULT_CONGESTION_RAMP,
  opacityForValue,
  SCENE_LAYER_IDS,
  type ColorRamp,
} from '@simtj/playback';
import type { RoadsIndex } from '../session/roads';
import { LAYER_IDS, LAYER_ORDER } from './layer-ids';
import { tolerateRemovedMap } from './map-removed';

export type EdgeMetrics = ContractOf<'EdgeMetrics'>;
export type EdgeMetricName = 'meanSpeedMps' | 'meanWaitingTimeSeconds' | 'occupancyPercent';

/** Unit of each `EdgeMetrics` field (the D-02 unit map covers run metrics, not per-edge ones). */
export const EDGE_METRIC_UNITS: Readonly<Record<EdgeMetricName, string>> = {
  meanSpeedMps: 'm/s',
  meanWaitingTimeSeconds: 's',
  occupancyPercent: '%',
};

export const CONGESTION_SOURCE_ID = 'simtj-pb-congestion';

export function isEdgeMetricName(name: string): name is EdgeMetricName {
  return name in EDGE_METRIC_UNITS;
}

/** The roads edges as GeoJSON with one `color` property each (`noDataColor` where no value, 5.4). */
export function buildCongestionGeoJson(
  roads: RoadsIndex,
  metrics: EdgeMetrics,
  ramp: ColorRamp = DEFAULT_CONGESTION_RAMP,
): unknown {
  const metric: EdgeMetricName = isEdgeMetricName(ramp.metric) ? ramp.metric : 'occupancyPercent';
  const byEdge = new Map(metrics.items.map((item) => [item.edgeId, item[metric]]));
  return {
    type: 'FeatureCollection',
    features: roads.features
      .filter((f) => f.kind === 'edge')
      .map((f) => ({
        type: 'Feature',
        properties: {
          edgeId: f.id,
          color: colorForValue(ramp, byEdge.get(f.id)),
          opacity: opacityForValue(ramp, byEdge.get(f.id)),
        },
        geometry: f.geometry,
      })),
  };
}

export interface CongestionMap {
  getSource(id: string): unknown;
  addSource(id: string, source: unknown): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
}

/**
 * Line width in pixels by zoom: about 1.5 px at z13 to about 4 px at z18, thinner than the road
 * drawn under it, so the road geometry stays readable (28.2).
 */
export const CONGESTION_LINE_WIDTH = ['interpolate', ['linear'], ['zoom'], 13, 1.5, 18, 4] as const;
/** A hair of blur to soften the edge: no glow and no casing (28.2). */
export const CONGESTION_LINE_BLUR = 0.4;
/**
 * Layers the congestion overlay goes BELOW, nearest first (28.4): the lane markings, arrows and
 * signal heads of the scene (so markings stay visible), then the playback layers above it. The
 * lane and junction surfaces are not in the list, so the overlay is drawn over the asphalt.
 */
export const CONGESTION_ANCHORS: readonly string[] = [
  SCENE_LAYER_IDS.markingSolid,
  SCENE_LAYER_IDS.markingDashed,
  SCENE_LAYER_IDS.arrows,
  ...LAYER_ORDER.filter((id) => id !== LAYER_IDS.congestion),
];
/** The first of `CONGESTION_ANCHORS` that exists on the map, or `undefined` (add on top). */
export function chooseCongestionAnchor(
  map: Pick<CongestionMap, 'getLayer'>,
  extra: readonly string[] = [],
): string | undefined {
  return [...extra, ...CONGESTION_ANCHORS].find((id) => map.getLayer(id) !== undefined);
}
export function mountCongestionLayer(
  map: CongestionMap,
  data: unknown,
  beforeId?: string,
): () => void {
  map.addSource(CONGESTION_SOURCE_ID, { type: 'geojson', data });
  map.addLayer(
    {
      id: LAYER_IDS.congestion,
      type: 'line',
      source: CONGESTION_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-width': CONGESTION_LINE_WIDTH,
        'line-color': ['get', 'color'],
        'line-opacity': ['get', 'opacity'],
        'line-blur': CONGESTION_LINE_BLUR,
      },
    },
    beforeId !== undefined && map.getLayer(beforeId) !== undefined
      ? beforeId
      : chooseCongestionAnchor(map),
  );
  return () => {
    tolerateRemovedMap(() => {
      if (map.getLayer(LAYER_IDS.congestion) !== undefined) map.removeLayer(LAYER_IDS.congestion);
      if (map.getSource(CONGESTION_SOURCE_ID) !== undefined) {
        map.removeSource(CONGESTION_SOURCE_ID);
      }
    });
  };
}
