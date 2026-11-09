// Component `project` (design "Function map"): POST /projects, GET /projects,
// GET /projects/{projectId}.
import { ID_SCHEMAS, ProjectSchema, pageResponseSchema } from '@simtj/contracts';
import { createProject, getProject, listProjects } from '../domain/projects.js';
import { createDispatcher } from '../http/dispatch.js';
import { PROJECT_LIST_LIMITS, resolveLimit } from '../http/paging.js';
import { route } from '../http/pipeline.js';
import { createProjectComponentDeps } from '../runtime/deps.js';

/** `POST /projects`: Admin only (`project.create`, 8.8); no membership item (8.2). */
export const createProjectRoute = route<{ name: string }>(
  {
    routeKey: 'POST /projects',
    permission: 'project.create',
    projectScoped: false,
    idempotent: true,
    body: 'CreateProjectRequest',
    path: {},
    response: 'Project',
  },
  async ({ body, caller, deps, idempotency }) => {
    const project = await createProject(deps, {
      sub: caller.sub,
      name: body.name,
      ...(idempotency === null
        ? {}
        : {
            ...(idempotency.reserved['projectId'] === undefined
              ? {}
              : { reservedProjectId: idempotency.reserved['projectId'] }),
            saveReserved: (projectId: string) => idempotency.saveReserved({ projectId }),
          }),
    });
    return { status: 201, body: project };
  },
);

/** `GET /projects?limit&cursor`: any resolved role; the list is membership-filtered (8.3, 8.4). */
export const listProjectsRoute = route<undefined, { limit?: number; cursor?: string }>(
  {
    routeKey: 'GET /projects',
    permission: 'ROLE_ONLY',
    projectScoped: false,
    idempotent: false,
    query: 'PageQuery',
    path: {},
    response: { schema: pageResponseSchema(ProjectSchema) },
  },
  async ({ query, caller, deps }) => {
    const limit = resolveLimit(query.limit, PROJECT_LIST_LIMITS);
    const page = await listProjects(deps.db, {
      sub: caller.sub,
      role: caller.role,
      limit,
      cursor: query.cursor,
    });
    return { status: 200, body: page };
  },
);

/** `GET /projects/{projectId}`: `project.view` on a Visible_Project (8.6). */
export const getProjectRoute = route<undefined, undefined, { projectId: string }>(
  {
    routeKey: 'GET /projects/{projectId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: { projectId: ID_SCHEMAS.prj },
    response: 'Project',
  },
  async ({ path, deps }) => ({ status: 200, body: await getProject(deps.db, path.projectId) }),
);

export const handler = createDispatcher(
  {
    'POST /projects': createProjectRoute,
    'GET /projects': listProjectsRoute,
    'GET /projects/{projectId}': getProjectRoute,
  },
  createProjectComponentDeps,
);
