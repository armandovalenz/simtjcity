// Component `default-demand-trigger` (geospatial-persistence Requirement 30 criterion 1): the
// Default_Demand_Trigger. A state of the NetworkPrep state machine invokes it after the
// preparation task ends, which is after, and outside, the Network_Preparer's `READY` write.
// It never throws: a failure here must not fail the preparation execution (30.11).
import { ID_PATTERNS, UUID_PATTERN } from '@simtj/contracts';
import { triggerDefaultDemand, type DefaultDemandDeps } from '../domain/default-demand.js';
import { createDefaultDemandComponentDeps } from '../runtime/deps.js';

export interface TriggerResult {
  readonly outcome: 'STARTED' | 'EXISTING' | 'FAILED' | 'SKIPPED' | 'ERROR' | 'INVALID_PAYLOAD';
  readonly code?: string;
}

/**
 * Accepts the NetworkPrep job input `{ projectId, correlationId, jobId }`, where `jobId` is the
 * `areaId`, or the explicit `{ projectId, areaId, correlationId }`.
 */
export async function onNetworkPrepared(
  deps: DefaultDemandDeps,
  event: unknown,
): Promise<TriggerResult> {
  const p = typeof event === 'object' && event !== null ? (event as Record<string, unknown>) : {};
  const areaId = p['areaId'] ?? p['jobId'];
  const projectId = p['projectId'];
  const correlationId = p['correlationId'];
  if (
    typeof projectId !== 'string' ||
    !ID_PATTERNS.prj.test(projectId) ||
    typeof areaId !== 'string' ||
    !ID_PATTERNS.area.test(areaId) ||
    typeof correlationId !== 'string' ||
    !UUID_PATTERN.test(correlationId)
  ) {
    return { outcome: 'INVALID_PAYLOAD' };
  }
  return triggerDefaultDemand(deps, { projectId, areaId, correlationId });
}

let sharedDeps: DefaultDemandDeps | undefined;
export const handler = (event: unknown): Promise<TriggerResult> => {
  sharedDeps ??= createDefaultDemandComponentDeps() as DefaultDemandDeps;
  return onNetworkPrepared(sharedDeps, event);
};
