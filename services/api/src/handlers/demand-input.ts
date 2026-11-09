// Component `demand-input` (design "Function map"): demand builds and demand revisions.
// The demand-switch route is served by the `version` component (GP-6).
import {
  DemandBuildSchema,
  DemandPointerViewSchema,
  ID_SCHEMAS,
  pageResponseSchema,
  type CreateDemandBuildRequest,
} from '@simtj/contracts';
import {
  createDemandBuild,
  getDemandBuild,
  getDemandRevision,
  listDemandRevisions,
} from '../domain/demand.js';
import { createDispatcher } from '../http/dispatch.js';
import { resolveLimit, type LimitBounds } from '../http/paging.js';
import { route } from '../http/pipeline.js';
import { createDemandInputComponentDeps } from '../runtime/deps.js';

/** Demand revision list: 1 to 50 (27.13). */
export const DEMAND_LIST_LIMITS: LimitBounds = Object.freeze({ default: 50, max: 50 });

const projectPath = { projectId: ID_SCHEMAS.prj };

/** `POST /projects/{projectId}/demand-builds`: `demand.edit`, 202 (27.1, 27.7). */
export const createDemandBuildRoute = route<
  CreateDemandBuildRequest,
  undefined,
  { projectId: string }
>(
  {
    routeKey: 'POST /projects/{projectId}/demand-builds',
    permission: 'demand.edit',
    projectScoped: true,
    idempotent: true,
    body: 'CreateDemandBuildRequest',
    path: projectPath,
    response: 'DemandBuild',
  },
  async ({ body, caller, correlationId, deps, path, idempotency }) => ({
    status: 202,
    body: await createDemandBuild(deps, {
      projectId: path.projectId,
      sub: caller.sub,
      correlationId,
      request: body,
      ...(idempotency === null
        ? {}
        : {
            reserved: idempotency.reserved,
            saveReserved: (reserved: Record<string, string>) => idempotency.saveReserved(reserved),
          }),
    }),
  }),
);

/** `GET /projects/{projectId}/demand-builds/{demandBuildId}` (27.12). */
export const getDemandBuildRoute = route<
  undefined,
  undefined,
  { projectId: string; demandBuildId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/demand-builds/{demandBuildId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: { ...projectPath, demandBuildId: ID_SCHEMAS.dbuild },
    response: { schema: DemandBuildSchema },
  },
  async ({ deps, path }) => ({
    status: 200,
    body: await getDemandBuild(deps.db, path.projectId, path.demandBuildId),
  }),
);

/** `GET /projects/{projectId}/demand-revisions?zoneSetRevisionId&limit&cursor` (27.13). */
export const listDemandRevisionsRoute = route<
  undefined,
  { limit?: number; cursor?: string; zoneSetRevisionId?: string },
  { projectId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/demand-revisions',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    query: 'ZoneSetQuery',
    path: projectPath,
    response: { schema: pageResponseSchema(DemandPointerViewSchema) },
  },
  async ({ query, caller, deps, path }) => ({
    status: 200,
    body: await listDemandRevisions(deps.db, {
      sub: caller.sub,
      projectId: path.projectId,
      zoneSetRevisionId: query.zoneSetRevisionId,
      limit: resolveLimit(query.limit, DEMAND_LIST_LIMITS),
      cursor: query.cursor,
    }),
  }),
);

/** `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` (27.20, 27.21). */
export const getDemandRevisionRoute = route<
  undefined,
  undefined,
  { projectId: string; demandRevisionId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/demand-revisions/{demandRevisionId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: { ...projectPath, demandRevisionId: ID_SCHEMAS.demand },
    response: 'DemandPointerView',
  },
  async ({ deps, path }) => ({
    status: 200,
    body: await getDemandRevision(deps.db, path.projectId, path.demandRevisionId),
  }),
);

export const handler = createDispatcher(
  {
    'POST /projects/{projectId}/demand-builds': createDemandBuildRoute,
    'GET /projects/{projectId}/demand-builds/{demandBuildId}': getDemandBuildRoute,
    'GET /projects/{projectId}/demand-revisions': listDemandRevisionsRoute,
    'GET /projects/{projectId}/demand-revisions/{demandRevisionId}': getDemandRevisionRoute,
  },
  createDemandInputComponentDeps,
);
