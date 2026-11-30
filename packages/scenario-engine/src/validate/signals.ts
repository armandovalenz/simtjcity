// Step 5: the cycle time of every junction whose signal the patch set edits (3.4, ED-3, ED-3, A-30).
// A cycle outside the bounds is an ERROR unless the network revision's own cycle was already out
// of range on the same side and the patch set does not move it further out (option B, 2026-11-29).
import {
  MAX_SIGNAL_CYCLE_SECONDS,
  MIN_SIGNAL_CYCLE_SECONDS,
  type PatchSet,
} from '@simtj/contracts';
import type { EffectiveNetwork } from '../effective-network.js';
import { makeIssue, type ValidationIssue } from './issue.js';
function sum(phases: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const seconds of phases.values()) total += seconds;
  return total;
}
/** True when `cycle` is out of range but no further out than an already out-of-range `base`. */
export function isGrandfatheredCycle(base: number, cycle: number): boolean {
  if (cycle > MAX_SIGNAL_CYCLE_SECONDS) return base > MAX_SIGNAL_CYCLE_SECONDS && cycle <= base;
  if (cycle < MIN_SIGNAL_CYCLE_SECONDS) return base < MIN_SIGNAL_CYCLE_SECONDS && cycle >= base;
  return false;
}
export function signalIssues(
  patchSet: PatchSet,
  effective: EffectiveNetwork,
  base: EffectiveNetwork,
): ValidationIssue[] {
  const edited = new Set<string>();
  for (const operation of patchSet.operations) {
    if (operation.type === 'SET_SIGNAL_PHASE') edited.add(operation.junctionId);
  }
  const range = `${String(MIN_SIGNAL_CYCLE_SECONDS)} to ${String(MAX_SIGNAL_CYCLE_SECONDS)} seconds`;
  const issues: ValidationIssue[] = [];
  for (const junctionId of edited) {
    // A junction whose signal the patch set removes has no cycle to check.
    if (!effective.signalized.has(junctionId)) continue;
    const phases = effective.phaseDurations.get(junctionId);
    if (phases === undefined) continue;
    const cycle = sum(phases);
    if (cycle >= MIN_SIGNAL_CYCLE_SECONDS && cycle <= MAX_SIGNAL_CYCLE_SECONDS) continue;
    const basePhases = base.phaseDurations.get(junctionId);
    const baseCycle = basePhases === undefined ? cycle : sum(basePhases);
    const baseOut = baseCycle < MIN_SIGNAL_CYCLE_SECONDS || baseCycle > MAX_SIGNAL_CYCLE_SECONDS;
    if (baseOut && isGrandfatheredCycle(baseCycle, cycle)) {
      issues.push(
        makeIssue(
          'SIGNAL_CYCLE_STILL_OUT_OF_RANGE',
          `The signal cycle at junction ${junctionId} is ${String(cycle)} seconds, outside the recommended ${range}. The network's original cycle is ${String(baseCycle)} seconds and this change does not make it worse.`,
          { affectedIds: [junctionId], cycleSeconds: cycle, baseCycleSeconds: baseCycle },
        ),
      );
      continue;
    }
    const original = baseOut
      ? ` The network's original cycle is ${String(baseCycle)} seconds, also outside the range.`
      : '';
    issues.push(
      makeIssue(
        'SIGNAL_CYCLE_OUT_OF_RANGE',
        `The signal cycle at junction ${junctionId} would be ${String(cycle)} seconds; it must be between ${range}.${original}`,
        {
          affectedIds: [junctionId],
          cycleSeconds: cycle,
          ...(baseOut ? { baseCycleSeconds: baseCycle } : {}),
        },
      ),
    );
  }
  return issues;
}
