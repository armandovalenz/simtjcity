// `lib/routes.ts` — the HTTP API route table, as data (design "Route table").
//
// This module is the single, typed source of truth for every route the
// Api_Stack exposes: the HTTP method, the path, the `ComponentId` that backs it,
// and whether the route is throttled as an agent route (1 rps / burst 3, the two
// product-agent request routes). It is DATA only: task 17.1 establishes the
// table and the types; tasks 17.2, 17.3 and 17.4 attach the actual
// `HttpLambdaIntegration`s to each `ComponentId`, and task 17.6 asserts the full
// set (every route carries the JWT authorizer, the agent routes are throttled,
// and the method/path/function triples match this table exactly).
//
// Why a data table rather than inline `addRoutes` calls:
//
//  - `integrated-e2e` compares this exported list against the deployed API (its
//    A-16), so the route surface has one reviewable declaration (design "Route
//    table": "The route list lives in `lib/routes.ts` as data").
//  - Every route in the design uses the JWT authorizer; by making the table pure
//    data we let the Api_Stack apply the default authorizer once and let the
//    17.6 test fail on any route that somehow escapes it (10.2).
//  - No route writes a Limits_Parameter or the Fallback_Flag (5.14); the table
//    carries only read/command routes, and the functions behind them get their
//    `ssm:GetParameter` grants from `PERMISSIONS`, never a write.
//
// The `ComponentId` values here are exactly the routed components of the design
// "Function inventory": the `services/api` request/response functions, the
// `comparison` function, the three `run-*` functions on the Simulation_Stack,
// the two AI API functions, and `project-delete-api`. The non-routed functions
// (`orphan-sweeper`, the workers, the state-machine steps, `iot-authorizer`,
// `pre-token`) never appear in this table.

import type { ComponentId } from './limits.js';

/**
 * The HTTP methods a route may use. These are the methods that appear in the
 * design "Route table"; `HEAD`/`OPTIONS` are handled by API Gateway's CORS
 * preflight and are not declared as routes.
 */
export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/**
 * One row of the route table: one or more methods on a single path, backed by
 * one `ComponentId`. A row with several methods (e.g. `GET`/`POST` on
 * `/projects/{projectId}/members`) is one integration bound to each method, so
 * the Api_Stack adds it with `addRoutes({ path, methods, integration })`.
 */
export interface RouteDefinition {
  /** The HTTP method(s) this route serves. */
  readonly methods: readonly RouteMethod[];
  /** The route path, in API Gateway v2 `{param}` form. */
  readonly path: string;
  /** The `ComponentId` whose `ComponentFunction` backs this route. */
  readonly component: ComponentId;
  /**
   * `true` for the two product-agent request routes, which are throttled at
   * 1 rps / burst 3 (design "Route table" `agent` column, 5.11). Every other
   * route uses the stage default throttle (20 rps / burst 40). Omitted ⇒ `false`.
   */
  readonly agentThrottle?: boolean;
  /**
   * The Request_Register id(s) this route traces to (design "Route table"
   * `Source` column). Kept for the `integrated-e2e` comparison and for
   * provenance; it does not affect synthesis.
   */
  readonly source: string;
}

/**
 * The complete route table (design "Route table"), in table order. Every route
 * uses the JWT authorizer (applied as the API default authorizer by the
 * Api_Stack); the two `agentThrottle` routes additionally carry the 1 rps /
 * burst 3 route throttle.
 *
 * Task 17.1 defines this data. Tasks 17.2 / 17.3 / 17.4 attach the integrations
 * keyed by `component`; task 17.6 asserts the full set.
 */
export const ROUTES: readonly RouteDefinition[] = [
  // `project` — IR-005
  { methods: ['GET'], path: '/projects', component: 'project', source: 'IR-005' },
  { methods: ['POST'], path: '/projects', component: 'project', source: 'IR-005' },
  { methods: ['GET'], path: '/projects/{projectId}', component: 'project', source: 'IR-005' },

  // `project-delete-api` — IR-019 (22.1, geo 29.8)
  {
    methods: ['DELETE'],
    path: '/projects/{projectId}',
    component: 'project-delete-api',
    source: 'IR-019',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/deletion',
    component: 'project-delete-api',
    source: 'IR-019',
  },

  // `membership` — IR-003, IR-005
  {
    methods: ['GET', 'POST'],
    path: '/projects/{projectId}/members',
    component: 'membership',
    source: 'IR-003, IR-005',
  },
  {
    methods: ['GET', 'PUT', 'DELETE'],
    path: '/projects/{projectId}/members/{userSub}',
    component: 'membership',
    source: 'IR-003, IR-005',
  },

  // `area` — IR-008 (D-14), IR-009
  { methods: ['GET'], path: '/fixture-boundary', component: 'area', source: 'IR-008' },
  {
    methods: ['POST'],
    path: '/projects/{projectId}/areas',
    component: 'area',
    source: 'IR-008',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas',
    component: 'area',
    source: 'IR-008',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas/{areaId}',
    component: 'area',
    source: 'IR-008, IR-009',
  },

  // `artifact-access` — IR-005
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/feature-index',
    component: 'artifact-access',
    source: 'IR-005',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role}',
    component: 'artifact-access',
    source: 'IR-005',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/artifacts/{role}',
    component: 'artifact-access',
    source: 'IR-005',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/demand-revisions/{demandRevisionId}/artifacts/{role}',
    component: 'artifact-access',
    source: 'IR-005',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/artifacts/{role}',
    component: 'artifact-access',
    source: 'IR-005',
  },

  // `artifact-access` — IR-043 (citywide transit catalog, DC-47)
  {
    methods: ['GET'],
    path: '/transit/catalog/artifacts/{role}',
    component: 'artifact-access',
    source: 'IR-043',
  },
  // `zone-set` — IR-006 (D-14)
  {
    methods: ['POST'],
    path: '/projects/{projectId}/areas/{areaId}/zone-sets',
    component: 'zone-set',
    source: 'IR-006',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas/{areaId}/zone-sets',
    component: 'zone-set',
    source: 'IR-006',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}',
    component: 'zone-set',
    source: 'IR-006',
  },

  // `demand-input` — IR-007 (D-14)
  {
    methods: ['POST'],
    path: '/projects/{projectId}/demand-builds',
    component: 'demand-input',
    source: 'IR-007',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/demand-builds/{demandBuildId}',
    component: 'demand-input',
    source: 'IR-007',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/demand-revisions',
    component: 'demand-input',
    source: 'IR-007',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/demand-revisions/{demandRevisionId}',
    component: 'demand-input',
    source: 'IR-007',
  },

  // `default-demand` — IR-037 (D-15)
  {
    methods: ['POST'],
    path: '/projects/{projectId}/areas/{areaId}/default-demand',
    component: 'default-demand',
    source: 'IR-037',
  },
  // `version` — IR-005
  {
    methods: ['POST', 'GET'],
    path: '/projects/{projectId}/scenarios',
    component: 'version',
    source: 'IR-005',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/scenarios/{scenarioId}',
    component: 'version',
    source: 'IR-005',
  },
  {
    methods: ['POST', 'GET'],
    path: '/projects/{projectId}/scenarios/{scenarioId}/versions',
    component: 'version',
    source: 'IR-005',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}',
    component: 'version',
    source: 'IR-005',
  },
  // Served by the `version` dispatcher (services/api handlers/version.ts), not
  // `demand-input`; the demand-switch creates a new scenario version.
  {
    methods: ['POST'],
    path: '/projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch',
    component: 'version',
    source: 'IR-007',
  },

  // `approval` — IR-005
  {
    methods: ['POST'],
    path: '/projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve',
    component: 'approval',
    source: 'IR-005',
  },
  // Reject of a Helper_Proposal candidate (task 17.4, IR-046): the same `approval` function and
  // JWT authorizer, default throttle, as the approve route; the handler requires `proposal.approve`.
  {
    methods: ['POST'],
    path: '/projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/reject',
    component: 'approval',
    source: 'IR-046',
  },

  // `allowlist-admin` — IR-004
  {
    methods: ['GET', 'POST'],
    path: '/admin/users',
    component: 'allowlist-admin',
    source: 'IR-004',
  },
  {
    methods: ['PUT'],
    path: '/admin/users/{userSub}/role',
    component: 'allowlist-admin',
    source: 'IR-004',
  },
  {
    methods: ['POST'],
    path: '/admin/users/{userSub}/disable',
    component: 'allowlist-admin',
    source: 'IR-004',
  },
  {
    methods: ['POST'],
    path: '/admin/users/{userSub}/enable',
    component: 'allowlist-admin',
    source: 'IR-004',
  },

  // `run-create` / `run-read` / `run-cancel` — IR-012 (Simulation_Stack functions)
  { methods: ['POST'], path: '/runs', component: 'run-create', source: 'IR-012' },
  { methods: ['GET'], path: '/runs/{runId}', component: 'run-read', source: 'IR-012' },
  { methods: ['GET'], path: '/runs/{runId}/results', component: 'run-read', source: 'IR-012' },
  {
    methods: ['GET'],
    path: '/scenarios/{scenarioId}/runs',
    component: 'run-read',
    source: 'IR-012',
  },
  { methods: ['POST'], path: '/runs/{runId}/cancel', component: 'run-cancel', source: 'IR-012' },

  // `comparison` — IR-014
  { methods: ['POST'], path: '/comparisons', component: 'comparison', source: 'IR-014' },
  {
    methods: ['GET'],
    path: '/comparisons/{comparisonId}',
    component: 'comparison',
    source: 'IR-014',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/comparisons',
    component: 'comparison',
    source: 'IR-014',
  },

  // `planning-api` — IR-015 (POST request route throttled as an agent route)
  {
    methods: ['POST'],
    path: '/projects/{projectId}/ai/planning-requests',
    component: 'planning-api',
    agentThrottle: true,
    source: 'IR-015',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/ai/planning-requests/{requestId}',
    component: 'planning-api',
    source: 'IR-015',
  },

  // `helper` — IR-045 (AI Helper; forwards to the planning runtime)
  {
    methods: ['POST'],
    path: '/projects/{projectId}/ai/helper/chat',
    component: 'helper',
    agentThrottle: true,
    source: 'IR-045',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/ai/helper/memory',
    component: 'helper',
    source: 'IR-045',
  },
  {
    methods: ['POST'],
    path: '/projects/{projectId}/ai/helper/memory/clear',
    component: 'helper',
    source: 'IR-045',
  },
  // IR-049 (Spín delegation): durable Recommendation records on the same `helper` function.
  {
    methods: ['GET'],
    path: '/projects/{projectId}/ai/recommendations',
    component: 'helper',
    source: 'IR-049',
  },
  {
    methods: ['GET', 'DELETE'],
    path: '/projects/{projectId}/ai/recommendations/{recommendationId}',
    component: 'helper',
    source: 'IR-049',
  },
  {
    methods: ['PUT'],
    path: '/projects/{projectId}/ai/planning-requests/{requestId}/recommendation',
    component: 'helper',
    source: 'IR-049',
  },
  {
    methods: ['PUT'],
    path: '/projects/{projectId}/ai/evaluation-requests/{requestId}/recommendation',
    component: 'helper',
    source: 'IR-049',
  },
  // `evaluation-api` — IR-016 (POST request route throttled as an agent route)
  {
    methods: ['POST'],
    path: '/projects/{projectId}/ai/evaluation-requests',
    component: 'evaluation-api',
    agentThrottle: true,
    source: 'IR-016',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/ai/evaluation-requests',
    component: 'evaluation-api',
    source: 'IR-016',
  },
  {
    methods: ['GET'],
    path: '/projects/{projectId}/ai/evaluation-requests/{requestId}',
    component: 'evaluation-api',
    source: 'IR-016',
  },
] as const;

/**
 * The `ComponentId`s that back at least one route (design "Function inventory"
 * routed functions). Derived from `ROUTES` so it cannot drift from the table.
 * The Api_Stack uses this to know which functions need a route integration.
 */
export const ROUTED_COMPONENTS: ReadonlySet<ComponentId> = new Set(
  ROUTES.map((route) => route.component),
);

/**
 * The four allowed CORS request headers (design "CORS", 10.3). `Authorization`
 * carries the Cognito bearer token; `Content-Type` the JSON body; the SimTJ
 * idempotency and correlation headers are the only custom headers the API reads.
 */
export const CORS_ALLOW_HEADERS: readonly string[] = [
  'Authorization',
  'Content-Type',
  'Idempotency-Key',
  'X-Correlation-Id',
] as const;

/** The CORS preflight cache lifetime: 600 seconds (design "CORS", 10.3). */
export const CORS_MAX_AGE_SECONDS = 600 as const;

/**
 * The union of every HTTP method used across `ROUTES`, in a stable order. The
 * Api_Stack maps this to `CorsHttpMethod[]` for `allowMethods` (design "CORS":
 * "`allowMethods` = union of route methods"). `OPTIONS` is added by the CORS
 * preflight itself and is not in the route table.
 */
export function corsAllowedMethods(): readonly RouteMethod[] {
  const order: readonly RouteMethod[] = ['GET', 'POST', 'PUT', 'DELETE'];
  const used = new Set<RouteMethod>();
  for (const route of ROUTES) {
    for (const method of route.methods) used.add(method);
  }
  return order.filter((method) => used.has(method));
}

/** The default stage throttle: 20 requests/second steady state (design, 5.11). */
export const STAGE_THROTTLE_RATE = 20 as const;
/** The default stage throttle: burst of 40 requests (design, 5.11). */
export const STAGE_THROTTLE_BURST = 40 as const;
/** The agent-route throttle: 1 request/second steady state (design, 5.11). */
export const AGENT_THROTTLE_RATE = 1 as const;
/** The agent-route throttle: burst of 3 requests (design, 5.11). */
export const AGENT_THROTTLE_BURST = 3 as const;
