// Metrics port: counters and durations emitted by the lifecycle handlers.
export interface Metrics {
  count(name: string, value?: number, dimensions?: Readonly<Record<string, string>>): void;
  duration(name: string, milliseconds: number, dimensions?: Readonly<Record<string, string>>): void;
  /** One measured value with an EMF unit (for example `Seconds` for a run's wall clock). */
  value(
    name: string,
    value: number,
    unit: MetricUnit,
    dimensions?: Readonly<Record<string, string>>,
  ): void;
}
export type MetricUnit = 'Count' | 'Milliseconds' | 'Seconds' | 'None';
