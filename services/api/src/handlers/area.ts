// Component `area` (design "Function map"): GET /fixture-boundary,
// POST /projects/{projectId}/areas, GET /projects/{projectId}/areas[/{areaId}].
import {
  CreateStudyAreaRequestSchema,
  ID_SCHEMAS,
  StudyAreaSchema,
  pageResponseSchema,
  type CreateStudyAreaRequest,
} from '@simtj/contracts';
import { createArea, getArea, getFixtureBoundary, listAreas } from '../domain/areas.js';
import { createDispatcher } from '../http/dispatch.js';
import { PROJECT_LIST_LIMITS, resolveLimit } from '../http/paging.js';
import { route } from '../http/pipeline.js';
import { createAreaComponentDeps } from '../runtime/deps.js';

/** `GET /fixture-boundary`: any resolved role; reads no project item (1.14, 1.15). */
export const getFixtureBoundaryRoute = route(
  {
    routeKey: 'GET /fixture-boundary',
    permission: 'ROLE_ONLY',
    projectScoped: false,
    idempotent: false,
    path: {},
    response: 'FixtureBoundaryResponse',
  },
  async ({ deps }) => ({ status: 200, body: await getFixtureBoundary(deps.params) }),
);

/** `POST /projects/{projectId}/areas`: `studyArea.prepare` (1.1); 202 with the PENDING area (1.6). */
export const createAreaRoute = route<CreateStudyAreaRequest, undefined, { projectId: string }>(
  {
    routeKey: 'POST /projects/{projectId}/areas',
    permission: 'studyArea.prepare',
    projectScoped: true,
    idempotent: true,
    body: 'CreateStudyAreaRequest',
    path: { projectId: ID_SCHEMAS.prj },
    response: 'StudyArea',
  },
  async ({ body, path, correlationId, deps, idempotency }) => {
    const area = await createArea(deps, {
      projectId: path.projectId,
      name: body.name,
      boundary: body.boundary,
      correlationId,
      ...(idempotency === null
        ? {}
        : {
            reserved: idempotency.reserved,
            saveReserved: (reserved) => idempotency.saveReserved(reserved),
          }),
    });
    return { status: 202, body: area };
  },
);

/** `GET /projects/{projectId}/areas/{areaId}`: `project.view` (1.12). */
export const getAreaRoute = route<undefined, undefined, { projectId: string; areaId: string }>(
  {
    routeKey: 'GET /projects/{projectId}/areas/{areaId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: { projectId: ID_SCHEMAS.prj, areaId: ID_SCHEMAS.area },
    response: 'StudyArea',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await getArea(deps.db, path.projectId, path.areaId),
  }),
);

/** `GET /projects/{projectId}/areas?limit&cursor`: `project.view`, oldest first (17.3). */
export const listAreasRoute = route<
  undefined,
  { limit?: number; cursor?: string },
  { projectId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/areas',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    query: 'PageQuery',
    path: { projectId: ID_SCHEMAS.prj },
    response: { schema: pageResponseSchema(StudyAreaSchema) },
  },
  async ({ path, query, caller, deps }) => {
    const page = await listAreas(deps.db, {
      sub: caller.sub,
      projectId: path.projectId,
      limit: resolveLimit(query.limit, PROJECT_LIST_LIMITS),
      cursor: query.cursor,
    });
    return { status: 200, body: page };
  },
);

export const handler = createDispatcher(
  {
    'GET /fixture-boundary': getFixtureBoundaryRoute,
    'POST /projects/{projectId}/areas': createAreaRoute,
    'GET /projects/{projectId}/areas/{areaId}': getAreaRoute,
    'GET /projects/{projectId}/areas': listAreasRoute,
  },
  createAreaComponentDeps,
);

// Re-exported so the request contract the route validates is visible to readers.
export { CreateStudyAreaRequestSchema };
