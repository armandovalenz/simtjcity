// Component `artifact-access` (design "Function map"): `getArtifactUrl` for the
// feature-index route and the four artifact routes (Requirement 15, 7.8).
import { ID_SCHEMAS, VersionIdSchema } from '@simtj/contracts';
import { issueArtifactUrl, issueTransitCatalogUrl } from '../domain/artifacts.js';
import { createDispatcher } from '../http/dispatch.js';
import { route, type PathParamValidator } from '../http/pipeline.js';
import { createArtifactComponentDeps } from '../runtime/deps.js';

const MAX_ROLE_PARAM_LENGTH = 128;

/**
 * Accepts any bounded string; the allowlist check is `resolveArtifactKey`, which
 * answers `VALIDATION_ERROR` for an unknown role, `..` or a raw key (15.4).
 */
const roleParam: PathParamValidator<string> = {
  safeParse: (value) =>
    typeof value === 'string' && value.length > 0 && value.length <= MAX_ROLE_PARAM_LENGTH
      ? { success: true, data: value }
      : { success: false },
};

const BASE = 'GET /projects/{projectId}';

type NetworkPath = {
  projectId: string;
  areaId: string;
  networkRevisionId: string;
};

const networkPath = {
  projectId: ID_SCHEMAS.prj,
  areaId: ID_SCHEMAS.area,
  networkRevisionId: ID_SCHEMAS.net,
};

/** `GET …/revisions/{networkRevisionId}/feature-index`: the network route with `role = featureIndex` (7.8). */
export const getFeatureIndexRoute = route<undefined, undefined, NetworkPath>(
  {
    routeKey: `${BASE}/areas/{areaId}/revisions/{networkRevisionId}/feature-index`,
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: networkPath,
    response: 'PresignedArtifact',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await issueArtifactUrl(deps, 'network', path, 'featureIndex'),
  }),
);

export const getNetworkArtifactRoute = route<undefined, undefined, NetworkPath & { role: string }>(
  {
    routeKey: `${BASE}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role}`,
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: { ...networkPath, role: roleParam },
    response: 'PresignedArtifact',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await issueArtifactUrl(deps, 'network', path, path.role),
  }),
);

export const getZoneSetArtifactRoute = route<
  undefined,
  undefined,
  { projectId: string; areaId: string; zoneSetRevisionId: string; role: string }
>(
  {
    routeKey: `${BASE}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/artifacts/{role}`,
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: {
      projectId: ID_SCHEMAS.prj,
      areaId: ID_SCHEMAS.area,
      zoneSetRevisionId: ID_SCHEMAS.zones,
      role: roleParam,
    },
    response: 'PresignedArtifact',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await issueArtifactUrl(deps, 'zoneSet', path, path.role),
  }),
);

export const getDemandArtifactRoute = route<
  undefined,
  undefined,
  { projectId: string; demandRevisionId: string; role: string }
>(
  {
    routeKey: `${BASE}/demand-revisions/{demandRevisionId}/artifacts/{role}`,
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: { projectId: ID_SCHEMAS.prj, demandRevisionId: ID_SCHEMAS.demand, role: roleParam },
    response: 'PresignedArtifact',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await issueArtifactUrl(deps, 'demand', path, path.role),
  }),
);

export const getVersionArtifactRoute = route<
  undefined,
  undefined,
  { projectId: string; scenarioId: string; versionId: string; role: string }
>(
  {
    routeKey: `${BASE}/scenarios/{scenarioId}/versions/{versionId}/artifacts/{role}`,
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: {
      projectId: ID_SCHEMAS.prj,
      scenarioId: ID_SCHEMAS.scn,
      versionId: VersionIdSchema,
      role: roleParam,
    },
    response: 'PresignedArtifact',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await issueArtifactUrl(
      deps,
      'scenarioVersion',
      {
        projectId: path.projectId,
        scenarioId: path.scenarioId,
        scenarioVersionId: path.versionId,
      },
      path.role,
    ),
  }),
);

/**
 * `GET /transit/catalog/artifacts/{role}`: any resolved role, citywide reference
 * data (not project-scoped). The catalog version is `TRANSIT_CATALOG_VERSION`.
 */
export const getTransitCatalogArtifactRoute = route<undefined, undefined, { role: string }>(
  {
    routeKey: 'GET /transit/catalog/artifacts/{role}',
    permission: 'ROLE_ONLY',
    projectScoped: false,
    idempotent: false,
    path: { role: roleParam },
    response: 'PresignedArtifact',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await issueTransitCatalogUrl(deps, process.env['TRANSIT_CATALOG_VERSION'], path.role),
  }),
);

export const handler = createDispatcher(
  {
    [`${BASE}/areas/{areaId}/revisions/{networkRevisionId}/feature-index`]: getFeatureIndexRoute,
    [`${BASE}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role}`]:
      getNetworkArtifactRoute,
    [`${BASE}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/artifacts/{role}`]:
      getZoneSetArtifactRoute,
    [`${BASE}/demand-revisions/{demandRevisionId}/artifacts/{role}`]: getDemandArtifactRoute,
    [`${BASE}/scenarios/{scenarioId}/versions/{versionId}/artifacts/{role}`]:
      getVersionArtifactRoute,
    'GET /transit/catalog/artifacts/{role}': getTransitCatalogArtifactRoute,
  },
  createArtifactComponentDeps,
);
