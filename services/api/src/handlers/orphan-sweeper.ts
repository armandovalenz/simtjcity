// Component `orphan-sweeper` (design "Function map"): `sweep`, triggered by
// EventBridge `rate(1 day)`. Deletes unreferenced network, zone set and scenario
// version objects older than 24 hours and stops cleanly before the 300 s timeout.
import {
  SWEEPER_SAFETY_MARGIN_MS,
  SWEEPER_TIMEOUT_MS,
  runSweep,
  type SweepDeps,
  type SweepSummary,
} from '../domain/sweeper.js';
import { createSweeperComponentDeps } from '../runtime/deps.js';

/** The part of the Lambda context the sweeper reads. */
export interface SweeperContext {
  getRemainingTimeInMillis?: () => number;
}

/**
 * Runs one sweep. The deadline is the Lambda's remaining time minus the safety
 * margin, or the configured timeout minus the margin when no context is given.
 */
export async function sweep(deps: SweepDeps, context?: SweeperContext): Promise<SweepSummary> {
  const remaining = context?.getRemainingTimeInMillis?.() ?? SWEEPER_TIMEOUT_MS;
  const budgetMs = Math.max(0, remaining - SWEEPER_SAFETY_MARGIN_MS);
  return runSweep(deps, { deadlineEpochMs: deps.clock.now().getTime() + budgetMs });
}

let sharedDeps: SweepDeps | undefined;

export const handler = (_event: unknown, context?: SweeperContext): Promise<SweepSummary> => {
  sharedDeps ??= createSweeperComponentDeps();
  return sweep(sharedDeps, context);
};
