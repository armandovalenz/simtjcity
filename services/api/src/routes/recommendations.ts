// Routes of component `helper` (recommendation routes, spin-agent-delegation tasks 4a.2 and 4a.2a).
// Durable `Recommendation` records of completed delegated planning and evaluation requests:
//
//   GET    /projects/{projectId}/ai/recommendations                              list, newest first
//   GET    /projects/{projectId}/ai/recommendations/{recommendationId}           one record
//   DELETE /projects/{projectId}/ai/recommendations/{recommendationId}           creator or owner
//   PUT    /projects/{projectId}/ai/planning-requests/{requestId}/recommendation    capture
//   PUT    /projects/{projectId}/ai/evaluation-requests/{requestId}/recommendation  capture
//
// Reads need `evaluation.view`, like evaluation reports. Capture is the trigger that needs
// no new infrastructure: the Delegation card calls it once when its poll shows a SUCCEEDED
// request, and Spín's reply never writes a record. The call is idempotent, so a second
// poll, a second tab or a retry returns the same record.
import {
  ID_PATTERNS,
  ID_SCHEMAS,
  RecommendationSchema,
  pageResponseSchema,
  type PageQuery,
} from '@simtj/contracts';
import { createNetworkFeatureLookup } from '../adapters/aws/network-feature-lookup.js';
import { DbRecommendationStore } from '../adapters/aws/recommendation-store.js';
import { bearerToken, memoryRuntimeSessionId } from '../domain/helper-chat.js';
import {
  canDeleteRecommendation,
  captureRecommendation,
  type RecommendationSource,
} from '../domain/recommendations.js';
import type { NetworkFeatureLookup } from '../domain/recommendation-targets.js';
import { decodeCursor } from '../http/cursor.js';
import { DomainError } from '../http/errors.js';
import { asStartKey, nextCursorOf, resolveLimit, type LimitBounds } from '../http/paging.js';
import { route, type Deps, type RequestContext } from '../http/pipeline.js';
import type { Db } from '../ports/db.js';
import type { HelperAgent, HelperAgentCall } from '../ports/helper-agent.js';
import {
  DelegationGatewayError,
  type HelperDelegationGateway,
} from '../ports/helper-delegation.js';
import type { RecommendationStore } from '../ports/recommendations.js';
import { projectPk, RECOMMENDATION_SK_PREFIX } from '../store/items.js';

const P = '/projects/{projectId}/ai';
export const RECOMMENDATION_LIST_ROUTE = `GET ${P}/recommendations`;
export const RECOMMENDATION_GET_ROUTE = `GET ${P}/recommendations/{recommendationId}`;
export const RECOMMENDATION_DELETE_ROUTE = `DELETE ${P}/recommendations/{recommendationId}`;
export const RECOMMENDATION_CAPTURE_PLANNING_ROUTE = `PUT ${P}/planning-requests/{requestId}/recommendation`;
export const RECOMMENDATION_CAPTURE_EVALUATION_ROUTE = `PUT ${P}/evaluation-requests/{requestId}/recommendation`;

/** `GET …/recommendations`: 1 to 50, default 20. */
export const RECOMMENDATION_LIST_LIMITS: LimitBounds = Object.freeze({ default: 20, max: 50 });

const REC = ID_PATTERNS.rec.source.slice(1, -1);

export interface RecommendationRouteOptions {
  readonly store: (db: Db) => RecommendationStore;
  /** The delegation gateway over the request's `Db`; undefined when it is not configured. */
  readonly gateway: (db: Db) => HelperDelegationGateway | undefined;
  readonly featureLookup: (deps: Deps, projectId: string, areaId: string) => NetworkFeatureLookup;
  /** Writes the memory entry; undefined writes none. */
  readonly memory: HelperAgent | undefined;
}

/** Production wiring: `Db` store, the lookup over the artifact bucket, no gateway without env. */
export function productionRecommendationOptions(
  gateway: (db: Db) => HelperDelegationGateway | undefined,
  memory: HelperAgent,
): RecommendationRouteOptions {
  return {
    store: (db) => new DbRecommendationStore(db),
    gateway,
    featureLookup: (deps, projectId, areaId) =>
      createNetworkFeatureLookup({ blob: deps.blob, projectId, areaId }),
    memory,
  };
}

type ProjectPath = { projectId: string };
const PROJECT_PATH = { projectId: ID_SCHEMAS.prj };
const RECORD_PATH = { projectId: ID_SCHEMAS.prj, recommendationId: ID_SCHEMAS.rec };
const REQUEST_PATH = { projectId: ID_SCHEMAS.prj, requestId: ID_SCHEMAS.req };
const PAGE = pageResponseSchema(RecommendationSchema);

/** Maps a failed gateway read of the source result to the answer the caller sees. */
function gatewayFailure(error: unknown): never {
  if (error instanceof DelegationGatewayError) {
    switch (error.kind) {
      case 'NOT_ALLOWED':
        throw new DomainError('FORBIDDEN');
      case 'INVALID':
        throw new DomainError('NOT_FOUND');
      case 'RATE_LIMITED':
        throw new DomainError('RATE_LIMITED');
      case 'UNAVAILABLE':
        throw new DomainError('SERVICE_UNAVAILABLE');
    }
  }
  throw error;
}

function memoryCall(
  ctx: RequestContext<unknown, unknown, ProjectPath & { requestId?: string }>,
): HelperAgentCall {
  return {
    projectId: ctx.path.projectId,
    callerSub: ctx.caller.sub,
    accessToken: bearerToken(ctx.headers),
    correlationId: ctx.correlationId,
    requestId: ctx.requestId,
    runtimeSessionId: memoryRuntimeSessionId(ctx.path.projectId, ctx.caller.sub),
  };
}

export function makeRecommendationRoutes(options: RecommendationRouteOptions) {
  const list = route<undefined, PageQuery, ProjectPath>(
    {
      routeKey: RECOMMENDATION_LIST_ROUTE,
      permission: 'evaluation.view',
      projectScoped: true,
      idempotent: false,
      query: 'PageQuery',
      path: PROJECT_PATH,
      response: { schema: PAGE },
    },
    async ({ query, caller, deps, path }) => {
      const partition = projectPk(path.projectId);
      const startKey =
        query.cursor === undefined
          ? undefined
          : asStartKey(
              decodeCursor(query.cursor, {
                sub: caller.sub,
                partition: `${partition}#RECOMMENDATIONS`,
                lastKeyPatterns: {
                  PK: new RegExp(`^${partition}$`),
                  SK: new RegExp(`^${RECOMMENDATION_SK_PREFIX}${REC}$`),
                },
              }),
            );
      const page = await options.store(deps.db).list(path.projectId, {
        limit: resolveLimit(query.limit, RECOMMENDATION_LIST_LIMITS),
        ...(startKey === undefined ? {} : { startKey }),
      });
      return {
        status: 200,
        body: {
          items: page.items,
          nextCursor: nextCursorOf(page.lastKey, {
            sub: caller.sub,
            partition: `${partition}#RECOMMENDATIONS`,
          }),
        },
      };
    },
  );

  const get = route<undefined, undefined, { projectId: string; recommendationId: string }>(
    {
      routeKey: RECOMMENDATION_GET_ROUTE,
      permission: 'evaluation.view',
      projectScoped: true,
      idempotent: false,
      path: RECORD_PATH,
      response: 'Recommendation',
    },
    async ({ deps, path }) => {
      const record = await options.store(deps.db).get(path.projectId, path.recommendationId);
      if (record === null) throw new DomainError('NOT_FOUND');
      return { status: 200, body: record };
    },
  );

  const remove = route<undefined, undefined, { projectId: string; recommendationId: string }>(
    {
      routeKey: RECOMMENDATION_DELETE_ROUTE,
      permission: 'evaluation.view',
      projectScoped: true,
      idempotent: false,
      path: RECORD_PATH,
      response: { empty: true },
    },
    async ({ deps, path, caller, correlationId, requestId }) => {
      const store = options.store(deps.db);
      const record = await store.get(path.projectId, path.recommendationId);
      if (record === null) throw new DomainError('NOT_FOUND');
      const allowed = await canDeleteRecommendation(
        deps.db,
        { projectId: path.projectId, sub: caller.sub, role: caller.role },
        record,
      );
      // A member who may read but not delete gets 403: the record is visible to them anyway.
      if (!allowed) throw new DomainError('FORBIDDEN');
      await store.delete(path.projectId, path.recommendationId);
      deps.logger.log('info', 'recommendation.deleted', {
        requestId,
        correlationId,
        projectId: path.projectId,
        recommendationId: path.recommendationId,
      });
      return { status: 204 };
    },
  );

  const capture = (source: RecommendationSource) =>
    route<undefined, undefined, { projectId: string; requestId: string }>(
      {
        routeKey:
          source === 'planning'
            ? RECOMMENDATION_CAPTURE_PLANNING_ROUTE
            : RECOMMENDATION_CAPTURE_EVALUATION_ROUTE,
        permission: 'evaluation.view',
        projectScoped: true,
        idempotent: false,
        path: REQUEST_PATH,
        response: 'Recommendation',
      },
      async (ctx) => {
        const gateway = options.gateway(ctx.deps.db);
        if (gateway === undefined) throw new DomainError('SERVICE_UNAVAILABLE');
        try {
          const outcome = await captureRecommendation(
            {
              db: ctx.deps.db,
              clock: ctx.deps.clock,
              ids: ctx.deps.ids,
              logger: ctx.deps.logger,
              store: options.store(ctx.deps.db),
              gateway,
              featureLookup: (projectId, areaId) =>
                options.featureLookup(ctx.deps, projectId, areaId),
              ...(options.memory === undefined ? {} : { memory: options.memory }),
            },
            {
              projectId: ctx.path.projectId,
              source,
              sourceRequestId: ctx.path.requestId,
              sub: ctx.caller.sub,
              role: ctx.caller.role,
              accessToken: bearerToken(ctx.headers),
              correlationId: ctx.correlationId,
              requestId: ctx.requestId,
              memoryCall: memoryCall(ctx),
            },
          );
          return { status: outcome.kind === 'CREATED' ? 201 : 200, body: outcome.record };
        } catch (error) {
          return gatewayFailure(error);
        }
      },
    );

  return {
    [RECOMMENDATION_LIST_ROUTE]: list,
    [RECOMMENDATION_GET_ROUTE]: get,
    [RECOMMENDATION_DELETE_ROUTE]: remove,
    [RECOMMENDATION_CAPTURE_PLANNING_ROUTE]: capture('planning'),
    [RECOMMENDATION_CAPTURE_EVALUATION_ROUTE]: capture('evaluation'),
  };
}
