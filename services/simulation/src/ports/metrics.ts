// Metrics port: counters and durations emitted by the lifecycle handlers.
export interface Metrics {
  count(name: string, value?: number, dimensions?: Readonly<Record<string, string>>): void;
  duration(name: string, milliseconds: number, dimensions?: Readonly<Record<string, string>>): void;
}
