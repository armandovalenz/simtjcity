import { D02_METRICS, type D02Metric } from '@simtj/contracts';

export type MetricsLike = Readonly<Record<D02Metric, number>>;
export interface DeltaLike {
  readonly metric: D02Metric;
  readonly candidateRunId: string;
  readonly delta: number;
}
export const DELTA_TOLERANCE = 1e-9;

/** Independent oracle: candidate - baseline. Imports nothing from services/comparison. */
export function oracleDeltas(baseline: MetricsLike, candidate: MetricsLike): Record<D02Metric, number> {
  return Object.fromEntries(D02_METRICS.map((m) => [m, candidate[m] - baseline[m]])) as Record<D02Metric, number>;
}

export interface DeltaCheck {
  readonly ok: boolean;
  readonly code: 'E2E_DELTA_MISMATCH' | null;
  readonly mismatches: readonly { metric: D02Metric; candidateRunId: string; expected: number | null; actual: number | null }[];
}

export function checkDeltas(
  comparable: boolean,
  baseline: MetricsLike,
  candidates: ReadonlyMap<string, MetricsLike>,
  deltas: readonly DeltaLike[],
): DeltaCheck {
  const mismatches: { metric: D02Metric; candidateRunId: string; expected: number | null; actual: number | null }[] = [];
  if (!comparable) {
    mismatches.push({ metric: D02_METRICS[0], candidateRunId: '*', expected: null, actual: null });
  }
  for (const [runId, cm] of candidates) {
    const exp = oracleDeltas(baseline, cm);
    for (const metric of D02_METRICS) {
      const entries = deltas.filter((d) => d.metric === metric && d.candidateRunId === runId);
      const e = entries[0];
      if (entries.length !== 1 || e === undefined) {
        mismatches.push({ metric, candidateRunId: runId, expected: exp[metric], actual: null });
      } else if (!(Math.abs(e.delta - exp[metric]) <= DELTA_TOLERANCE)) {
        mismatches.push({ metric, candidateRunId: runId, expected: exp[metric], actual: e.delta });
      }
    }
  }
  const ok = mismatches.length === 0;
  return { ok, code: ok ? null : 'E2E_DELTA_MISMATCH', mismatches };
}
