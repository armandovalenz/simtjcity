// Clock port: injected so tests never read wall-clock time.
export interface Clock {
  nowIso(): string;
  nowMs(): number;
}
