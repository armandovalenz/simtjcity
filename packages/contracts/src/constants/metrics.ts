// The D-02 comparison metric set and its fixed units (product.md D-02;
// Requirement 10.11). `RunMetrics`, `ComparisonResult` deltas and
// `EvaluationReport` findings all draw their metric names and units from here,
// so the five metrics and their units have one definition in the package.
//
// Keep this module free of imports from constants/bounds.ts to avoid a load
// cycle; it imports nothing.

/**
 * The five D-02 metrics, in the fixed order of `product.md` D-02 and Requirement
 * 10.11. A `RunMetrics` document carries one finite, non-negative number per
 * name, and `METRIC_UNITS` gives each its unit.
 */
export const D02_METRICS = [
  'meanTravelTimeSeconds',
  'meanWaitingTimeSeconds',
  'totalDelaySeconds',
  'throughputVehicles',
  'meanStopCount',
] as const;

export type D02Metric = (typeof D02_METRICS)[number];

/** The unit of a D-02 metric: `seconds`, `vehicles` or `stops` (10.11). */
export type MetricUnit = 'seconds' | 'vehicles' | 'stops';

/**
 * The unit mapped to each D-02 metric (10.11), one key per metric in
 * `D02_METRICS` order and no other key. `DeltaEntry.unit` must equal
 * `METRIC_UNITS[metric]` (RF-06).
 */
export const METRIC_UNITS: Readonly<Record<D02Metric, MetricUnit>> = Object.freeze({
  meanTravelTimeSeconds: 'seconds',
  meanWaitingTimeSeconds: 'seconds',
  totalDelaySeconds: 'seconds',
  throughputVehicles: 'vehicles',
  meanStopCount: 'stops',
});
