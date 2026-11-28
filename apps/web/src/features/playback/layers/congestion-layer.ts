// Congestion_Layer (Requirement 5, P1): shared types and placement rules. Mounted only when the
// Results_Response provides contract-validated per-edge metrics (`EdgeMetrics`, X-02): until
// `simulation-agent` produces and presigns them, `edgeMetrics` is `null` and the toggle stays
// disabled (5.5). The layer itself is the flat, animated flow ribbon of `congestion-flow-layer.ts`;
// its colors come from `colorForValue` of the same ramp the legend reads (5.6, PB-10).
import type { ContractOf } from '@simtj/contracts';
import { SCENE_LAYER_IDS } from '@simtj/playback';
import { LAYER_IDS, LAYER_ORDER } from './layer-ids';

export type EdgeMetrics = ContractOf<'EdgeMetrics'>;
export type EdgeMetricName = 'meanSpeedMps' | 'meanWaitingTimeSeconds' | 'occupancyPercent';

/** Unit of each `EdgeMetrics` field (the D-02 unit map covers run metrics, not per-edge ones). */
export const EDGE_METRIC_UNITS: Readonly<Record<EdgeMetricName, string>> = {
  meanSpeedMps: 'm/s',
  meanWaitingTimeSeconds: 's',
  occupancyPercent: '%',
};

export function isEdgeMetricName(name: string): name is EdgeMetricName {
  return name in EDGE_METRIC_UNITS;
}

export interface CongestionMap {
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  /** Only to find the first symbol layer, so the ribbons stay under labels when no anchor exists. */
  getStyle?(): { layers: ReadonlyArray<{ id: string; type: string }> };
}

/**
 * Layers the congestion ribbons go BELOW, nearest first (28.4): the signal heads of the scene, then
 * the playback layers above it (highlight, buildings, pedestrians, vehicles, telemetry). The lane
 * surfaces, markings and arrows are not in the list, so the ribbons are drawn over the asphalt, the
 * markings and the arrows, and under everything that must stay readable on top of them.
 */
export const CONGESTION_ANCHORS: readonly string[] = [
  SCENE_LAYER_IDS.heads,
  ...LAYER_ORDER.filter((id) => id !== LAYER_IDS.congestion),
];

/** The first of `CONGESTION_ANCHORS` that exists on the map, or `undefined` (add on top). */
export function chooseCongestionAnchor(
  map: Pick<CongestionMap, 'getLayer'>,
  extra: readonly string[] = [],
): string | undefined {
  return [...extra, ...CONGESTION_ANCHORS].find((id) => map.getLayer(id) !== undefined);
}
