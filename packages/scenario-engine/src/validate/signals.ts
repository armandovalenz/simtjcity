// Step 5: the cycle time of every junction whose signal the patch set edits (3.4, ED-3).
import {
  MAX_SIGNAL_CYCLE_SECONDS,
  MIN_SIGNAL_CYCLE_SECONDS,
  type PatchSet,
} from '@simtj/contracts';
import type { EffectiveNetwork } from '../effective-network.js';
import { makeIssue, type ValidationIssue } from './issue.js';

export function signalIssues(patchSet: PatchSet, effective: EffectiveNetwork): ValidationIssue[] {
  const edited = new Set<string>();
  for (const operation of patchSet.operations) {
    if (operation.type === 'SET_SIGNAL_PHASE') edited.add(operation.junctionId);
  }
  const issues: ValidationIssue[] = [];
  for (const junctionId of edited) {
    const phases = effective.phaseDurations.get(junctionId);
    if (phases === undefined) continue;
    let cycle = 0;
    for (const seconds of phases.values()) cycle += seconds;
    if (cycle < MIN_SIGNAL_CYCLE_SECONDS || cycle > MAX_SIGNAL_CYCLE_SECONDS) {
      issues.push(
        makeIssue(
          'SIGNAL_CYCLE_OUT_OF_RANGE',
          `The signal cycle at junction ${junctionId} is ${String(cycle)} seconds; it must be between ${String(MIN_SIGNAL_CYCLE_SECONDS)} and ${String(MAX_SIGNAL_CYCLE_SECONDS)}.`,
          { affectedIds: [junctionId] },
        ),
      );
    }
  }
  return issues;
}
