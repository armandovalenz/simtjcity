// Component `default-demand` (geospatial-persistence Requirement 30 criteria 12 and 13):
// `POST /projects/{projectId}/areas/{areaId}/default-demand`, the retry request of the
// Default_Demand_Service. The Default_Demand_Trigger is `default-demand-trigger.ts`.
import { ID_SCHEMAS } from '@simtj/contracts';
import { startDefaultDemand } from '../domain/default-demand.js';
import { createDispatcher } from '../http/dispatch.js';
import { route } from '../http/pipeline.js';
import { createDefaultDemandComponentDeps } from '../runtime/deps.js';

/**
 * `demand.edit` (30.13). 202 with the `defaultDemand` object when this request started a job for a
 * study area whose `defaultDemand` was absent or `FAILED`; 200 with the existing object and nothing
 * created when it is `PENDING`, `BUILDING` or `READY`; 409 `NETWORK_NOT_READY` otherwise (30.12).
 */
export const startDefaultDemandRoute = route<
  undefined,
  undefined,
  { projectId: string; areaId: string }
>(
  {
    routeKey: 'POST /projects/{projectId}/areas/{areaId}/default-demand',
    permission: 'demand.edit',
    projectScoped: true,
    idempotent: true,
    path: { projectId: ID_SCHEMAS.prj, areaId: ID_SCHEMAS.area },
    response: 'DefaultDemand',
  },
  async ({ path, correlationId, deps }) => {
    const result = await startDefaultDemand(
      { ...deps, logger: deps.logger },
      { projectId: path.projectId, areaId: path.areaId, correlationId },
    );
    return { status: result.kind === 'STARTED' ? 202 : 200, body: result.defaultDemand };
  },
);

export const handler = createDispatcher(
  { 'POST /projects/{projectId}/areas/{areaId}/default-demand': startDefaultDemandRoute },
  createDefaultDemandComponentDeps,
);
