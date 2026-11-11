// Congestion_Layer (Requirement 5, P1). Mounted only when the Results_Response provides
// contract-validated per-edge metrics (`EdgeMetrics`, X-02): until `simulation-agent` produces and
// presigns them, `edgeMetrics` is `null` and the toggle stays disabled (5.5). The color of an edge
// is `colorForValue(ramp, value)` written into a `color` property of the roads GeoJSON, and the
// paint reads `['get', 'color']`, so the tested function is the function that draws (5.6, PB-10).
import type { ContractOf } from '@simtj/contracts';
import { colorForValue, DEFAULT_CONGESTION_RAMP, type ColorRamp } from '@simtj/playback';
import type { RoadsIndex } from '../session/roads';
import { LAYER_IDS } from './layer-ids';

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
        properties: { edgeId: f.id, color: colorForValue(ramp, byEdge.get(f.id)) },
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
      paint: { 'line-width': 4, 'line-color': ['get', 'color'] },
    },
    beforeId !== undefined && map.getLayer(beforeId) !== undefined ? beforeId : undefined,
  );
  return () => {
    if (map.getLayer(LAYER_IDS.congestion) !== undefined) map.removeLayer(LAYER_IDS.congestion);
    if (map.getSource(CONGESTION_SOURCE_ID) !== undefined) map.removeSource(CONGESTION_SOURCE_ID);
  };
}
