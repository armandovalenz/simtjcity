// Metrics adapter: CloudWatch Embedded Metric Format lines written to a sink (stdout in
// Lambda). Names and dimensions are program constants; no request data goes into a metric.
import type { MetricUnit, Metrics } from '../../ports/metrics.js';

export const METRICS_NAMESPACE = 'SimTJ/Simulation';

function emf(
  name: string,
  value: number,
  unit: MetricUnit,
  dimensions: Readonly<Record<string, string>>,
  nowMs: number,
): string {
  return JSON.stringify({
    _aws: {
      Timestamp: nowMs,
      CloudWatchMetrics: [
        {
          Namespace: METRICS_NAMESPACE,
          Dimensions: [Object.keys(dimensions)],
          Metrics: [{ Name: name, Unit: unit }],
        },
      ],
    },
    ...dimensions,
    [name]: value,
  });
}

export class EmfMetrics implements Metrics {
  constructor(
    private readonly write: (line: string) => void = console.log,
    private readonly nowMs: () => number = Date.now,
  ) {}

  count(name: string, value = 1, dimensions: Readonly<Record<string, string>> = {}): void {
    this.write(emf(name, value, 'Count', dimensions, this.nowMs()));
  }

  duration(
    name: string,
    milliseconds: number,
    dimensions: Readonly<Record<string, string>> = {},
  ): void {
    this.write(emf(name, milliseconds, 'Milliseconds', dimensions, this.nowMs()));
  }
  value(
    name: string,
    value: number,
    unit: MetricUnit,
    dimensions: Readonly<Record<string, string>> = {},
  ): void {
    this.write(emf(name, value, unit, dimensions, this.nowMs()));
  }
}
