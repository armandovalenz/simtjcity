export function percentile(samples: readonly number[], p: number): number | null {
  if (samples.length === 0) return null;
  const s = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(rank, s.length) - 1] ?? null;
}

export type Measured =
  | { readonly value: number; readonly unit: string }
  | { readonly value: null; readonly reason: string };

export function measured(value: unknown, unit: string, reason: string): Measured {
  if (typeof value === 'number' && Number.isFinite(value)) return { value, unit };
  return { value: null, reason: reason.trim() === '' ? 'NOT_MEASURED' : reason };
}

export class LatencyRecorder {
  private readonly byTemplate = new Map<string, number[]>();
  record(template: string, ms: number): void {
    const l = this.byTemplate.get(template) ?? [];
    l.push(ms);
    this.byTemplate.set(template, l);
  }
  summary(template: string): { count: number; p50: number | null; p95: number | null } {
    const l = this.byTemplate.get(template) ?? [];
    return { count: l.length, p50: percentile(l, 50), p95: percentile(l, 95) };
  }
}
