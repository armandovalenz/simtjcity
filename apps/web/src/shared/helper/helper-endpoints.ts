// AI Helper endpoints (DC-49, slice 1, read-only). Shapes are `ContractOf<…>` from
// `@simtj/contracts`; the Api_Client validates the request body and the response against the
// `Helper*` schemas. The caller is the authenticated identity: no request carries a user ID.
import {
  ID_SCHEMAS,
  RecommendationSchema,
  pageResponseSchema,
  parseContract,
  type ContractIssues,
  type ContractOf,
} from '@simtj/contracts';
import { defineEndpoint } from '../api/define-endpoint';

export type HelperChatRequest = ContractOf<'HelperChatRequest'>;
export type HelperChatResponse = ContractOf<'HelperChatResponse'>;
export type HelperMemoryListRequest = ContractOf<'HelperMemoryListRequest'>;
export type HelperMemoryListResponse = ContractOf<'HelperMemoryListResponse'>;
export type HelperMemoryClearRequest = ContractOf<'HelperMemoryClearRequest'>;
export type HelperMemoryClearResponse = ContractOf<'HelperMemoryClearResponse'>;
export type HelperMemoryRecord = HelperMemoryListResponse['records'][number];
export type HelperUiAction = HelperChatResponse['uiActions'][number];
export type HelperCitation = HelperChatResponse['citations'][number];

const projectParams = { projectId: ID_SCHEMAS.prj } as const;

/** `POST /projects/{projectId}/ai/helper/chat`. A write: the client adds the Idempotency-Key. */
export const helperChat = defineEndpoint<HelperChatRequest, HelperChatResponse>({
  id: 'helper.chat',
  method: 'POST',
  path: '/projects/{projectId}/ai/helper/chat',
  params: projectParams,
  request: 'HelperChatRequest',
  response: 'HelperChatResponse',
  success: [200],
});

/** `GET /projects/{projectId}/ai/helper/memory`. Never cached: memory changes under the user. */
export const helperMemoryList = defineEndpoint<undefined, HelperMemoryListResponse>({
  id: 'helper.memory.list',
  method: 'GET',
  path: '/projects/{projectId}/ai/helper/memory',
  params: projectParams,
  response: 'HelperMemoryListResponse',
  success: [200],
  cache: false,
});

/** `POST /projects/{projectId}/ai/helper/memory/clear`. */
export const helperMemoryClear = defineEndpoint<
  HelperMemoryClearRequest,
  HelperMemoryClearResponse
>({
  id: 'helper.memory.clear',
  method: 'POST',
  path: '/projects/{projectId}/ai/helper/memory/clear',
  params: projectParams,
  request: 'HelperMemoryClearRequest',
  response: 'HelperMemoryClearResponse',
  success: [200],
});

export type MemoryListQuery =
  { ok: true; query: Record<string, string | number> } | { ok: false; issues: ContractIssues };

/**
 * Validates the GET parameters against `HelperMemoryListRequest` before they go on the query
 * string. `projectId` is a path parameter, so it is not in the returned query.
 */
export function buildMemoryListQuery(input: HelperMemoryListRequest): MemoryListQuery {
  const parsed = parseContract('HelperMemoryListRequest', input);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  const query: Record<string, string | number> = {};
  if (parsed.value.kind !== undefined) query['kind'] = parsed.value.kind;
  if (parsed.value.limit !== undefined) query['limit'] = parsed.value.limit;
  if (parsed.value.cursor !== undefined) query['cursor'] = parsed.value.cursor;
  return { ok: true, query };
}

// The Delegation card reads the requests the Helper_API started (spin-agent-delegation). These are
// the same routes the planning and comparison features use; `shared` declares its own copies
// because it cannot import a feature.
type DelegationPlanningView = ContractOf<'PlanningRequestView'>;
type DelegationEvaluationView = ContractOf<'EvaluationRequestView'>;
const requestParams = { projectId: ID_SCHEMAS.prj, requestId: ID_SCHEMAS.req } as const;

/** `GET /projects/{projectId}/ai/planning-requests/{requestId}`. Never cached: it is polled. */
export const helperPlanningRequestGet = defineEndpoint<undefined, DelegationPlanningView>({
  id: 'helper.delegation.planning.get',
  method: 'GET',
  path: '/projects/{projectId}/ai/planning-requests/{requestId}',
  params: requestParams,
  response: 'PlanningRequestView',
  success: [200],
  cache: false,
});

/** `GET /projects/{projectId}/ai/evaluation-requests/{requestId}`. Never cached: it is polled. */
export const helperEvaluationRequestGet = defineEndpoint<undefined, DelegationEvaluationView>({
  id: 'helper.delegation.evaluation.get',
  method: 'GET',
  path: '/projects/{projectId}/ai/evaluation-requests/{requestId}',
  params: requestParams,
  response: 'EvaluationRequestView',
  success: [200],
  cache: false,
});

// Durable recommendations (spin-agent-delegation 4a). The list keeps working after the Helper
// Memory entry expires, because it reads the project's `Recommendation` records.
export type StoredRecommendation = ContractOf<'Recommendation'>;
export type StoredRecommendationPage = {
  readonly items: StoredRecommendation[];
  readonly nextCursor: string | null;
};
const recommendationParams = {
  projectId: ID_SCHEMAS.prj,
  recommendationId: ID_SCHEMAS.rec,
} as const;

/** `GET /projects/{projectId}/ai/recommendations`, newest first. Never cached. */
export const helperRecommendationList = defineEndpoint<undefined, StoredRecommendationPage>({
  id: 'helper.recommendations.list',
  method: 'GET',
  path: '/projects/{projectId}/ai/recommendations',
  params: projectParams,
  response: null,
  responseSchema: pageResponseSchema(RecommendationSchema),
  success: [200],
  cache: false,
});

/** `DELETE /projects/{projectId}/ai/recommendations/{recommendationId}`: the creator or an owner. */
export const helperRecommendationDelete = defineEndpoint<undefined, null>({
  id: 'helper.recommendations.delete',
  method: 'DELETE',
  path: '/projects/{projectId}/ai/recommendations/{recommendationId}',
  params: recommendationParams,
  response: null,
  success: [204],
});

/** `PUT …/planning-requests/{requestId}/recommendation`: stores the result's recommendations once. */
export const helperPlanningRecommendationCapture = defineEndpoint<undefined, StoredRecommendation>({
  id: 'helper.recommendations.capture.planning',
  method: 'PUT',
  path: '/projects/{projectId}/ai/planning-requests/{requestId}/recommendation',
  params: requestParams,
  response: 'Recommendation',
  success: [201, 200],
});

/** `PUT …/evaluation-requests/{requestId}/recommendation`: stores the report's recommendations once. */
export const helperEvaluationRecommendationCapture = defineEndpoint<
  undefined,
  StoredRecommendation
>({
  id: 'helper.recommendations.capture.evaluation',
  method: 'PUT',
  path: '/projects/{projectId}/ai/evaluation-requests/{requestId}/recommendation',
  params: requestParams,
  response: 'Recommendation',
  success: [201, 200],
});
