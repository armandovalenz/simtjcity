// Component `demand-build-failure` (design "Function map", G-03): `onJobFailure`,
// the Catch target of the DemandBuild state machine. Moves a non-terminal
// Demand_Build to FAILED with one guarded UpdateItem.
import { recordJobFailure, type JobFailureResult } from '../domain/job-failure.js';
import { createJobFailureComponentDeps } from '../runtime/deps.js';
import type { Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';

export function onJobFailure(
  deps: { readonly db: Db; readonly logger: Logger },
  event: unknown,
): Promise<JobFailureResult> {
  return recordJobFailure(deps, 'demandBuild', event);
}

let sharedDeps: { readonly db: Db; readonly logger: Logger } | undefined;

export const handler = (event: unknown): Promise<JobFailureResult> => {
  sharedDeps ??= createJobFailureComponentDeps();
  return onJobFailure(sharedDeps, event);
};
