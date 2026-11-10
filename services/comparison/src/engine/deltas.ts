// Delta math (Requirements 5.2–5.7). Pure and unrounded. The operation order matches
// RF-06 so the contract refinement reproduces every number.
import {
  BETTER_DIRECTION,
  MAX_DELTA_PERCENT,
  METRIC_UNITS,
  type BetterDirection,
  type D02Metric,
  type DeltaEntry,
  type DeltaOutcome,
} from '@simtj/contracts';
import type { RunId } from '../ids.js';

/** `-0` becomes `0`, so canonical JSON never carries a signed zero (DC-15). */
export function normalizeZero(x: number): number {
  return x === 0 ? 0 : x;
}

/** By exact sign of `delta`; there is no tolerance band (A-08). */
export function outcomeOf(delta: number, direction: BetterDirection): DeltaOutcome {
  const d = normalizeZero(delta);
  if (d === 0) return 'UNCHANGED';
  return (d < 0 && direction === 'LOWER') || (d > 0 && direction === 'HIGHER')
    ? 'IMPROVED'
    : 'REGRESSED';
}

export function computeDeltaEntry(
  candidateRunId: RunId,
  metric: D02Metric,
  baseline: number,
  candidate: number,
): DeltaEntry {
  const delta = normalizeZero(candidate - baseline);
  const betterDirection = BETTER_DIRECTION[metric];
  // CR-04: a zero baseline, or a percentage that is not finite or exceeds the bound, is
  // declared with a reason rather than serialised as Infinity or clamped.
  const percent = baseline === 0 ? Number.NaN : (delta / baseline) * 100;
  const percentFields: Pick<DeltaEntry, 'deltaPercent' | 'deltaPercentReason'> =
    baseline === 0
      ? { deltaPercent: null, deltaPercentReason: 'ZERO_BASELINE' }
      : Number.isFinite(percent) && Math.abs(percent) <= MAX_DELTA_PERCENT
        ? { deltaPercent: normalizeZero(percent) }
        : { deltaPercent: null, deltaPercentReason: 'OUT_OF_RANGE' };
  return {
    candidateRunId,
    metric,
    unit: METRIC_UNITS[metric],
    baseline,
    candidate,
    delta,
    ...percentFields,
    betterDirection,
    outcome: outcomeOf(delta, betterDirection),
  };
}
