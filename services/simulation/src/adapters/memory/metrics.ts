import type { Metrics } from '../../ports/metrics.js';

export class MemoryMetrics implements Metrics {
  readonly counts: { name: string; value: number }[] = [];
  readonly durations: { name: string; milliseconds: number }[] = [];
  count(name: string, value = 1): void {
    this.counts.push({ name, value });
  }
  duration(name: string, milliseconds: number): void {
    this.durations.push({ name, milliseconds });
  }
  readonly values: {
    name: string;
    value: number;
    unit: string;
    dimensions: Readonly<Record<string, string>>;
  }[] = [];
  value(
    name: string,
    value: number,
    unit: string,
    dimensions: Readonly<Record<string, string>> = {},
  ): void {
    this.values.push({ name, value, unit, dimensions });
  }
}
