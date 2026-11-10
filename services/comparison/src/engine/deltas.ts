// Delta math (Requirements 5.2–5.7). Pure and unrounded. The operation order matches
// RF-06 so the contract refinement reproduces every number.
import {
  BETTER_DIRECTION,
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
  return {
    candidateRunId,
    metric,
    unit: METRIC_UNITS[metric],
    baseline,
    candidate,
    delta,
    deltaPercent: baseline === 0 ? null : normalizeZero((delta / baseline) * 100),
    betterDirection,
    outcome: outcomeOf(delta, betterDirection),
  };
}
