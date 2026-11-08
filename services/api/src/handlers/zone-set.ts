// Component `zone-set` (design "Function map"): create, list and read zone sets.
import {
  ID_SCHEMAS,
  ZoneSetManifestSchema,
  ZoneSetPointerSchema,
  pageResponseSchema,
  type CreateZoneSetRequest,
} from '@simtj/contracts';
import { createZoneSet, getZoneSet, listZoneSets } from '../domain/zone-sets.js';
import { createDispatcher } from '../http/dispatch.js';
import { resolveLimit, type LimitBounds } from '../http/paging.js';
import { route, type SchemaResponseSpec } from '../http/pipeline.js';
import { createVersionComponentDeps } from '../runtime/deps.js';

/** Zone set list: 1 to 50 (26.27). */
export const ZONE_SET_LIST_LIMITS: LimitBounds = Object.freeze({ default: 50, max: 50 });

const areaPath = { projectId: ID_SCHEMAS.prj, areaId: ID_SCHEMAS.area };
const zoneSetPath = { ...areaPath, zoneSetRevisionId: ID_SCHEMAS.zones };

/** `{ pointer, manifest }` of the read route (26.28). */
const zoneSetDetailResponse: SchemaResponseSpec = {
  schema: {
    safeParse(value: unknown) {
      const record = (typeof value === 'object' && value !== null ? value : {}) as Record<
        string,
        unknown
      >;
      const pointer = ZoneSetPointerSchema.safeParse(record['pointer']);
      const manifest = ZoneSetManifestSchema.safeParse(record['manifest']);
      if (!pointer.success || !manifest.success || Object.keys(record).length !== 2) {
        return { success: false } as const;
      }
      return { success: true, data: { pointer: pointer.data, manifest: manifest.data } } as const;
    },
  },
};

/** `POST …/areas/{areaId}/zone-sets`: `zones.manage`, 201 with the pointer (26.1, 26.22). */
export const createZoneSetRoute = route<
  CreateZoneSetRequest,
  undefined,
  { projectId: string; areaId: string }
>(
  {
    routeKey: 'POST /projects/{projectId}/areas/{areaId}/zone-sets',
    permission: 'zones.manage',
    projectScoped: true,
    idempotent: true,
    body: 'CreateZoneSetRequest',
    path: areaPath,
    response: 'ZoneSetPointer',
  },
  async ({ body, caller, deps, path, idempotency }) => ({
    status: 201,
    body: await createZoneSet(deps, {
      projectId: path.projectId,
      areaId: path.areaId,
      sub: caller.sub,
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

/** `GET …/areas/{areaId}/zone-sets` (26.27). */
export const listZoneSetsRoute = route<
  undefined,
  { limit?: number; cursor?: string },
  { projectId: string; areaId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/areas/{areaId}/zone-sets',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    query: 'PageQuery',
    path: areaPath,
    response: { schema: pageResponseSchema(ZoneSetPointerSchema) },
  },
  async ({ query, caller, deps, path }) => ({
    status: 200,
    body: await listZoneSets(deps.db, {
      sub: caller.sub,
      projectId: path.projectId,
      areaId: path.areaId,
      limit: resolveLimit(query.limit, ZONE_SET_LIST_LIMITS),
      cursor: query.cursor,
    }),
  }),
);

/** `GET …/areas/{areaId}/zone-sets/{zoneSetRevisionId}` (26.28). */
export const getZoneSetRoute = route<
  undefined,
  undefined,
  { projectId: string; areaId: string; zoneSetRevisionId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}',
    permission: 'project.view',
    projectScoped: true,
    idempotent: false,
    path: zoneSetPath,
    response: zoneSetDetailResponse,
  },
  async ({ deps, path }) => ({
    status: 200,
    body: await getZoneSet(deps, path.projectId, path.areaId, path.zoneSetRevisionId),
  }),
);

export const handler = createDispatcher(
  {
    'POST /projects/{projectId}/areas/{areaId}/zone-sets': createZoneSetRoute,
    'GET /projects/{projectId}/areas/{areaId}/zone-sets': listZoneSetsRoute,
    'GET /projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}': getZoneSetRoute,
  },
  createVersionComponentDeps,
);
