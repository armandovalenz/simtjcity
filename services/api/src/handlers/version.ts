// Component `version` (design "Function map"): scenarios and their versions.
// The demand-switch route (GP-6) is served here as well.
import {
  ID_SCHEMAS,
  ScenarioSchema,
  ScenarioVersionSchema,
  VersionIdSchema,
  pageResponseSchema,
  type CreateScenarioRequest,
  type CreateScenarioVersionRequest,
  type DemandSwitchRequest,
} from '@simtj/contracts';
import {
  createScenario,
  createVersion,
  demandSwitch,
  getScenario,
  getScenarioVersion,
  listProjectScenarios,
  listScenarioVersionsPage,
} from '../domain/versions.js';
import { enginePatchSetValidator, type PatchSetValidator } from '../domain/patch-set-validation.js';
import { createDispatcher } from '../http/dispatch.js';
import { resolveLimit, type LimitBounds } from '../http/paging.js';
import { route, type IdempotencyContext, type SchemaResponseSpec } from '../http/pipeline.js';
import { createVersionComponentDeps } from '../runtime/deps.js';

/** Version and scenario lists: 1 to 100, default 50 (11.4). */
export const VERSION_LIST_LIMITS: LimitBounds = Object.freeze({ default: 50, max: 100 });

/** `{ scenario, version }` of `POST …/scenarios` (design route table). */
const createScenarioResponse: SchemaResponseSpec = {
  schema: {
    safeParse(value: unknown) {
      const record = (typeof value === 'object' && value !== null ? value : {}) as Record<
        string,
        unknown
      >;
      const scenario = ScenarioSchema.safeParse(record['scenario']);
      const version = ScenarioVersionSchema.safeParse(record['version']);
      if (!scenario.success || !version.success || Object.keys(record).length !== 2) {
        return { success: false } as const;
      }
      return { success: true, data: { scenario: scenario.data, version: version.data } } as const;
    },
  },
};

const projectPath = { projectId: ID_SCHEMAS.prj };
const scenarioPath = { ...projectPath, scenarioId: ID_SCHEMAS.scn };
const versionPath = { ...scenarioPath, versionId: VersionIdSchema };

interface Reservations {
  readonly reserved?: Readonly<Record<string, string>>;
  readonly saveReserved?: (reserved: Record<string, string>) => Promise<boolean>;
}

function reservationsOf(idempotency: IdempotencyContext | null): Reservations {
  if (idempotency === null) return {};
  return {
    reserved: idempotency.reserved,
    saveReserved: (reserved) => idempotency.saveReserved(reserved),
  };
}

/** `POST /projects/{projectId}/scenarios` (2.11, 11.1 to 11.3). */
export const createScenarioRoute = route<CreateScenarioRequest, undefined, { projectId: string }>(
  {
    routeKey: 'POST /projects/{projectId}/scenarios',
    permission: 'scenarioVersion.save',
    projectScoped: true,
    idempotent: true,
    body: 'CreateScenarioRequest',
    path: projectPath,
    response: createScenarioResponse,
  },
  async ({ body, caller, deps, path, idempotency }) => {
    const created = await createScenario(deps, {
      projectId: path.projectId,
      sub: caller.sub,
      request: body,
      ...reservationsOf(idempotency),
    });
    return { status: 201, body: created };
  },
);

/** `GET /projects/{projectId}/scenarios`. */
export const listScenariosRoute = route<
  undefined,
  { limit?: number; cursor?: string },
  { projectId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/scenarios',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    query: 'PageQuery',
    path: projectPath,
    response: { schema: pageResponseSchema(ScenarioSchema) },
  },
  async ({ query, caller, deps, path }) => ({
    status: 200,
    body: await listProjectScenarios(deps.db, {
      sub: caller.sub,
      projectId: path.projectId,
      limit: resolveLimit(query.limit, VERSION_LIST_LIMITS),
      cursor: query.cursor,
    }),
  }),
);

/** `GET /projects/{projectId}/scenarios/{scenarioId}`. */
export const getScenarioRoute = route<
  undefined,
  undefined,
  { projectId: string; scenarioId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/scenarios/{scenarioId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: scenarioPath,
    response: 'Scenario',
  },
  async ({ deps, path }) => ({
    status: 200,
    body: await getScenario(deps.db, path.projectId, path.scenarioId),
  }),
);

/** `POST /projects/{projectId}/scenarios/{scenarioId}/versions` (4.1 to 4.8, 5). */
export function makeCreateVersionRoute(validator: PatchSetValidator) {
  return route<CreateScenarioVersionRequest, undefined, { projectId: string; scenarioId: string }>(
    {
      routeKey: 'POST /projects/{projectId}/scenarios/{scenarioId}/versions',
      permission: 'scenarioVersion.save',
      projectScoped: true,
      idempotent: true,
      body: 'CreateScenarioVersionRequest',
      path: scenarioPath,
      response: 'ScenarioVersion',
    },
    async ({ body, caller, deps, path, idempotency }) => {
      const version = await createVersion(deps, {
        projectId: path.projectId,
        scenarioId: path.scenarioId,
        sub: caller.sub,
        request: body,
        validator,
        ...reservationsOf(idempotency),
      });
      return { status: 201, body: version };
    },
  );
}

export const createVersionRoute = makeCreateVersionRoute(enginePatchSetValidator);

/** `GET /projects/{projectId}/scenarios/{scenarioId}/versions?limit&cursor`. */
export const listVersionsRoute = route<
  undefined,
  { limit?: number; cursor?: string },
  { projectId: string; scenarioId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/scenarios/{scenarioId}/versions',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    query: 'PageQuery',
    path: scenarioPath,
    response: { schema: pageResponseSchema(ScenarioVersionSchema) },
  },
  async ({ query, caller, deps, path }) => ({
    status: 200,
    body: await listScenarioVersionsPage(deps.db, {
      sub: caller.sub,
      projectId: path.projectId,
      scenarioId: path.scenarioId,
      limit: resolveLimit(query.limit, VERSION_LIST_LIMITS),
      cursor: query.cursor,
    }),
  }),
);

/** `GET /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}`. */
export const getVersionRoute = route<
  undefined,
  undefined,
  { projectId: string; scenarioId: string; versionId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: versionPath,
    response: 'ScenarioVersion',
  },
  async ({ deps, path }) => ({
    status: 200,
    body: await getScenarioVersion(deps.db, path.projectId, path.scenarioId, path.versionId),
  }),
);

/** `POST …/versions/{versionId}/demand-switch` (GP-6, 27.15 to 27.17): `demand.edit`. */
export const demandSwitchRoute = route<
  DemandSwitchRequest,
  undefined,
  { projectId: string; scenarioId: string; versionId: string }
>(
  {
    routeKey:
      'POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch',
    permission: 'demand.edit',
    projectScoped: true,
    idempotent: true,
    body: 'DemandSwitchRequest',
    path: versionPath,
    response: 'ScenarioVersion',
  },
  async ({ body, caller, deps, path, idempotency }) => ({
    status: 201,
    body: await demandSwitch(deps, {
      projectId: path.projectId,
      scenarioId: path.scenarioId,
      versionId: path.versionId,
      sub: caller.sub,
      request: body,
      ...reservationsOf(idempotency),
    }),
  }),
);

export const handler = createDispatcher(
  {
    'POST /projects/{projectId}/scenarios': createScenarioRoute,
    'GET /projects/{projectId}/scenarios': listScenariosRoute,
    'GET /projects/{projectId}/scenarios/{scenarioId}': getScenarioRoute,
    'POST /projects/{projectId}/scenarios/{scenarioId}/versions': createVersionRoute,
    'GET /projects/{projectId}/scenarios/{scenarioId}/versions': listVersionsRoute,
    'GET /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}': getVersionRoute,
    'POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch':
      demandSwitchRoute,
  },
  createVersionComponentDeps,
);
