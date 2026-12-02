// Component `helper`: the AI Helper chat and memory routes (DC-49). They forward to the
// planning product agent on AgentCore Runtime and add no data of their own: the API
// authorizes, binds the caller from the JWT, validates both directions and never stores
// a prompt or a reply.
import {
  FIELD_ERROR_MESSAGES,
  ID_SCHEMAS,
  type FieldError,
  type HelperAgentChatResponse,
  type HelperChatRequest,
  type HelperChatResponse,
  type HelperMemoryClearRequest,
  type HelperMemoryListRequest,
} from '@simtj/contracts';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { DbRecommendationStore } from '../adapters/aws/recommendation-store.js';
import { AgentCoreHelperAgent } from '../adapters/aws/helper-agent.js';
import { AwsHelperDelegationGateway, AwsRouteInvoker } from '../adapters/aws/helper-delegation.js';
import { createAgentCoreRuntimeClient } from '../adapters/aws/agentcore-client.js';
import { requireEnv } from '../adapters/aws/index.js';
import {
  agentFailureCategory,
  agentFailureCode,
  bearerToken,
  checkAgentReply,
  chatRuntimeSessionId,
  memoryRuntimeSessionId,
} from '../domain/helper-chat.js';
import { startHelperDelegation, type HelperDelegationAction } from '../domain/helper-delegation.js';
import { delegationFailureMessage } from '../domain/helper-delegation-messages.js';
import { persistHelperProposal } from '../domain/helper-proposals.js';
import { proposalFailureMessage } from '../domain/helper-proposal-messages.js';
import { enginePatchSetValidator, type PatchSetValidator } from '../domain/patch-set-validation.js';
import { readIdempotencyKey } from '../http/body.js';
import {
  makeRecommendationRoutes,
  productionRecommendationOptions,
} from '../routes/recommendations.js';
import { createDispatcher } from '../http/dispatch.js';
import { DomainError } from '../http/errors.js';
import { route, type RequestContext } from '../http/pipeline.js';
import { createHelperComponentDeps } from '../runtime/deps.js';
import { HelperAgentError, type HelperAgent, type HelperAgentCall } from '../ports/helper-agent.js';
import type { Db } from '../ports/db.js';
import type { HelperDelegationGateway } from '../ports/helper-delegation.js';
import type { RecommendationStore } from '../ports/recommendations.js';

/** Route keys follow the DC-49 contract header (`…/ai/helper/…`). One place to change. */
export const HELPER_CHAT_ROUTE = 'POST /projects/{projectId}/ai/helper/chat';
export const HELPER_MEMORY_LIST_ROUTE = 'GET /projects/{projectId}/ai/helper/memory';
export const HELPER_MEMORY_CLEAR_ROUTE = 'POST /projects/{projectId}/ai/helper/memory/clear';

/** The permission the three Helper routes require (DC-50). */
export const HELPER_PERMISSION = 'helper.use' as const;
const PROJECT_PATH = { projectId: ID_SCHEMAS.prj };
type ProjectPath = { projectId: string };

function invariant(path: string): FieldError {
  return { path, code: 'INVARIANT_VIOLATED', message: FIELD_ERROR_MESSAGES.INVARIANT_VIOLATED };
}

/** Path `projectId` and body `projectId` name one project, and the body key matches the header. */
function checkBodyScope(
  ctx: RequestContext<{ projectId: string; idempotencyKey: string }, unknown, ProjectPath>,
): void {
  const errors: FieldError[] = [];
  if (ctx.body.projectId !== ctx.path.projectId) errors.push(invariant('/projectId'));
  if (ctx.body.idempotencyKey !== readIdempotencyKey(ctx.headers)) {
    errors.push(invariant('/idempotencyKey'));
  }
  if (errors.length > 0) throw new DomainError('VALIDATION_ERROR', errors);
}

function agentCall(
  ctx: RequestContext<unknown, unknown, ProjectPath>,
  runtimeSessionId: string,
): HelperAgentCall {
  return {
    projectId: ctx.path.projectId,
    callerSub: ctx.caller.sub,
    accessToken: bearerToken(ctx.headers),
    correlationId: ctx.correlationId,
    requestId: ctx.requestId,
    runtimeSessionId,
  };
}

/**
 * Runs one agent operation and maps any failure to a coded `DomainError`. The log line holds
 * a failure category and the ids; never the runtime's message, the prompt or the reply.
 */
async function callAgent<T>(
  ctx: RequestContext<unknown, unknown, ProjectPath>,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const kind = error instanceof HelperAgentError ? error.kind : 'UNAVAILABLE';
    const agentErrorCode = error instanceof HelperAgentError ? error.agentErrorCode : undefined;
    const diagnostics = error instanceof HelperAgentError ? error.diagnostics : undefined;
    ctx.deps.logger.log('warn', 'helper_agent.failed', {
      requestId: ctx.requestId,
      correlationId: ctx.correlationId,
      projectId: ctx.path.projectId,
      routeKey: ctx.routeKey,
      errorCode: agentFailureCode(kind, agentErrorCode),
      failureCategory: agentFailureCategory(kind),
      ...(agentErrorCode === undefined ? {} : { agentErrorCode }),
      ...(diagnostics === undefined ? {} : diagnostics),
    });
    throw new DomainError(agentFailureCode(kind, agentErrorCode));
  }
}

/**
 * Delegation settings of the chat route (spin-agent-delegation). With `enabled` false, which
 * is the default, a delegation request from the agent is dropped and nothing is started. With
 * it true and no gateway (neither `gateway` nor one from `createGateway`), the request is
 * refused as unavailable.
 */
export interface HelperDelegationConfig {
  readonly enabled: () => boolean;
  readonly gateway?: HelperDelegationGateway;
  /** Builds the gateway over the request's `Db`; used when `gateway` is absent. */
  readonly createGateway?: (db: Db) => HelperDelegationGateway | undefined;
  /** The stored recommendations a plan may start from; without it that request is unavailable. */
  readonly recommendationStore?: (db: Db) => RecommendationStore;
}

let routeInvoker: AwsRouteInvoker | undefined;
/**
 * The production gateway: reads through `db` and starts planning and evaluation requests by
 * invoking their existing request Lambdas. It needs `PLANNING_API_FUNCTION` and
 * `EVALUATION_API_FUNCTION`; without both there is no gateway and chat answers
 * `DELEGATION_UNAVAILABLE`.
 */
export function awsGatewayFromEnv(
  db: Db,
  env: Readonly<Record<string, string | undefined>> = process.env,
): HelperDelegationGateway | undefined {
  const planningApiFunction = env['PLANNING_API_FUNCTION'];
  const evaluationApiFunction = env['EVALUATION_API_FUNCTION'];
  if (!planningApiFunction || !evaluationApiFunction) return undefined;
  routeInvoker ??= new AwsRouteInvoker(new LambdaClient({}));
  return new AwsHelperDelegationGateway({
    db,
    routes: routeInvoker,
    planningApiFunction,
    evaluationApiFunction,
  });
}

/** The environment flag, read on each request. Anything but the string `true` is off. */
export const delegationEnabledFromEnv = (
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean => env['SPIN_DELEGATION_ENABLED'] === 'true';

const DEFAULT_DELEGATION: HelperDelegationConfig = {
  enabled: () => delegationEnabledFromEnv(),
  createGateway: (db) => awsGatewayFromEnv(db),
  recommendationStore: (db) => new DbRecommendationStore(db),
};

/** `failureCategory` of a refused proposal in the log line: the key without its prefix. */
const refusalCategory = (failure: string): string =>
  failure === 'PROPOSAL_RATE_LIMITED' ? 'RATE_LIMITED' : failure.replace(/^PROPOSAL_/, '');

type AgentUiAction = HelperAgentChatResponse['uiActions'][number];
/** Agent-to-API members the browser never receives: a draft and a delegation request. */
type InternalUiAction = Extract<
  AgentUiAction,
  { type: 'proposeScenarioEdit' | 'delegateToPlanning' | 'delegateToEvaluation' }
>;

/** An agent action the API forwards to the browser unchanged. */
function isPublicAction(action: AgentUiAction): action is Exclude<AgentUiAction, InternalUiAction> {
  return (
    action.type !== 'proposeScenarioEdit' &&
    action.type !== 'delegateToPlanning' &&
    action.type !== 'delegateToEvaluation'
  );
}

/**
 * Turns the agent's reply into the public reply (17.5, 17.9 to 17.13, 17.52, 17.60). A
 * `proposeScenarioEdit` draft is stored and replaced by exactly one `reviewScenarioProposal`
 * card, or dropped and replaced by a fixed message; the browser never sees the draft.
 * A `delegateToPlanning` or `delegateToEvaluation` request is an instruction to the API, never
 * forwarded: with `SPIN_DELEGATION_ENABLED` on and no draft in the turn it starts one planning
 * or evaluation request (spin-agent-delegation); otherwise it is dropped and logged by type.
 */
async function publicReply(
  ctx: RequestContext<HelperChatRequest, unknown, ProjectPath>,
  reply: HelperAgentChatResponse,
  validator: PatchSetValidator,
  delegationConfig: HelperDelegationConfig,
): Promise<HelperChatResponse> {
  const { projectId } = ctx.path;
  const others: HelperChatResponse['uiActions'] = [];
  let draft: Extract<AgentUiAction, { type: 'proposeScenarioEdit' }> | undefined;
  let delegationRequest: HelperDelegationAction | undefined;
  for (const action of reply.uiActions) {
    if (action.type === 'proposeScenarioEdit') draft = action;
    else if (isPublicAction(action)) others.push(action);
    // The public reply has no delegation request member: it is executed below, or dropped.
    else delegationRequest = action;
  }
  const rest = {
    sessionId: reply.sessionId,
    reply: reply.reply,
    citations: reply.citations,
    disclosure: reply.disclosure,
    correlationId: reply.correlationId,
    ...(reply.usage === undefined ? {} : { usage: reply.usage }),
  };
  // One delegation per turn, and never next to a scenario edit draft: the draft wins and
  // the delegation request is dropped, so one turn starts at most one thing. With the flag
  // off the request is dropped too, which is the behaviour before delegation existed.
  if (delegationRequest !== undefined) {
    const enabled = delegationConfig.enabled();
    if (draft === undefined && enabled) {
      return delegate(ctx, rest, others, delegationRequest, delegationConfig);
    }
    ctx.deps.logger.log('info', 'helper_delegation.dropped', {
      requestId: ctx.requestId,
      correlationId: ctx.correlationId,
      projectId,
      step: delegationRequest.type,
      failureCategory: enabled ? 'DRAFT_PRESENT' : 'DELEGATION_DISABLED',
    });
  }
  if (draft === undefined) return { ...rest, uiActions: others };
  const fields = {
    requestId: ctx.requestId,
    correlationId: ctx.correlationId,
    projectId,
    ...(ctx.body.scenarioVersionId === undefined
      ? {}
      : { scenarioVersionId: ctx.body.scenarioVersionId }),
  };
  const outcome = await persistHelperProposal(ctx.deps, {
    projectId,
    sub: ctx.caller.sub,
    role: ctx.caller.role,
    request: ctx.body,
    draft,
    correlationId: ctx.correlationId,
    requestId: ctx.requestId,
    validator,
  });
  if (outcome.kind === 'STORED') {
    ctx.deps.logger.log('info', 'helper_proposal.persisted', {
      ...fields,
      proposalId: outcome.card.proposalId,
      candidateId: outcome.card.candidateId,
      ...(outcome.replay ? { step: 'replay' } : {}),
    });
    return { ...rest, uiActions: [...others, outcome.card] };
  }
  ctx.deps.logger.log('warn', 'helper_proposal.refused', {
    ...fields,
    failureCategory: refusalCategory(outcome.failure),
    ...(outcome.reasons.length === 0
      ? {}
      : { issueCodes: [...new Set(outcome.reasons.map((reason) => reason.code))].slice(0, 10) }),
  });
  return {
    ...rest,
    reply: proposalFailureMessage(
      ctx.body.locale,
      outcome.failure,
      outcome.featureIds,
      outcome.reasons,
    ),
    citations: [],
    uiActions: others,
  };
}

type PublicReplyBase = Omit<HelperChatResponse, 'uiActions' | 'delegation'>;

/**
 * Executes the agent's delegation request and builds the public reply: a `showDelegation`
 * action plus the `delegation` object, or the fixed refusal message and no card.
 */
async function delegate(
  ctx: RequestContext<HelperChatRequest, unknown, ProjectPath>,
  rest: PublicReplyBase,
  others: HelperChatResponse['uiActions'],
  action: HelperDelegationAction,
  config: HelperDelegationConfig,
): Promise<HelperChatResponse> {
  const refused = (
    failure: Parameters<typeof delegationFailureMessage>[1],
  ): HelperChatResponse => ({
    ...rest,
    reply: delegationFailureMessage(ctx.body.locale, failure),
    citations: [],
    uiActions: others,
  });
  const gateway = config.gateway ?? config.createGateway?.(ctx.deps.db);
  if (gateway === undefined) {
    ctx.deps.logger.log('warn', 'helper_delegation.failed', {
      requestId: ctx.requestId,
      correlationId: ctx.correlationId,
      projectId: ctx.path.projectId,
      delegationTarget: action.type === 'delegateToPlanning' ? 'planning' : 'evaluation',
      failureCategory: 'UNAVAILABLE',
    });
    return refused('DELEGATION_UNAVAILABLE');
  }
  const outcome = await startHelperDelegation(
    {
      db: ctx.deps.db,
      params: ctx.deps.params,
      clock: ctx.deps.clock,
      logger: ctx.deps.logger,
      gateway,
      ...(config.recommendationStore === undefined
        ? {}
        : { recommendations: config.recommendationStore(ctx.deps.db) }),
    },
    {
      projectId: ctx.path.projectId,
      sub: ctx.caller.sub,
      role: ctx.caller.role,
      request: ctx.body,
      action,
      correlationId: ctx.correlationId,
      requestId: ctx.requestId,
      accessToken: bearerToken(ctx.headers),
    },
  );
  if (outcome.kind === 'REFUSED') return refused(outcome.failure);
  return { ...rest, uiActions: [...others, outcome.action], delegation: outcome.delegation };
}

/** `POST …/ai/helper/chat`: one user turn. The agent's reply is validated before it returns. */
export function makeHelperChatRoute(
  agent: HelperAgent,
  validator: PatchSetValidator = enginePatchSetValidator,
  delegation: HelperDelegationConfig = DEFAULT_DELEGATION,
) {
  return route<HelperChatRequest, undefined, ProjectPath>(
    {
      routeKey: HELPER_CHAT_ROUTE,
      permission: HELPER_PERMISSION,
      projectScoped: true,
      idempotent: true,
      body: 'HelperChatRequest',
      path: PROJECT_PATH,
      response: 'HelperChatResponse',
    },
    async (ctx) => {
      checkBodyScope(ctx);
      const { body, path, caller } = ctx;
      const call = agentCall(ctx, chatRuntimeSessionId(path.projectId, body.sessionId, caller.sub));
      const agentReply = await callAgent(ctx, async () =>
        checkAgentReply('HelperAgentChatResponse', await agent.chat(call, body), {
          correlationId: ctx.correlationId,
          projectId: path.projectId,
          sessionId: body.sessionId,
        }),
      );
      return { status: 200, body: await publicReply(ctx, agentReply, validator, delegation) };
    },
  );
}

/** `GET …/ai/helper/memory?kind&limit&cursor`: the caller's own records, newest first. */
export function makeHelperMemoryListRoute(agent: HelperAgent) {
  return route<undefined, HelperMemoryListRequest, ProjectPath>(
    {
      routeKey: HELPER_MEMORY_LIST_ROUTE,
      permission: HELPER_PERMISSION,
      projectScoped: true,
      idempotent: false,
      query: 'HelperMemoryListRequest',
      normalizeQuery: (raw, path) => ({ projectId: path.projectId, ...raw }),
      path: PROJECT_PATH,
      response: 'HelperMemoryListResponse',
    },
    async (ctx) => {
      if (ctx.query.projectId !== ctx.path.projectId) {
        throw new DomainError('VALIDATION_ERROR', [invariant('/query/projectId')]);
      }
      const call = agentCall(ctx, memoryRuntimeSessionId(ctx.path.projectId, ctx.caller.sub));
      const reply = await callAgent(ctx, async () =>
        checkAgentReply('HelperMemoryListResponse', await agent.listMemory(call, ctx.query), {
          correlationId: ctx.correlationId,
          projectId: ctx.path.projectId,
        }),
      );
      return { status: 200, body: reply };
    },
  );
}

/** `POST …/ai/helper/memory/clear`: deletes the caller's own records. */
export function makeHelperMemoryClearRoute(agent: HelperAgent) {
  return route<HelperMemoryClearRequest, undefined, ProjectPath>(
    {
      routeKey: HELPER_MEMORY_CLEAR_ROUTE,
      permission: HELPER_PERMISSION,
      projectScoped: true,
      idempotent: true,
      body: 'HelperMemoryClearRequest',
      path: PROJECT_PATH,
      response: 'HelperMemoryClearResponse',
    },
    async (ctx) => {
      checkBodyScope(ctx);
      const call = agentCall(ctx, memoryRuntimeSessionId(ctx.path.projectId, ctx.caller.sub));
      const reply = await callAgent(ctx, async () =>
        checkAgentReply('HelperMemoryClearResponse', await agent.clearMemory(call, ctx.body), {
          correlationId: ctx.correlationId,
          projectId: ctx.path.projectId,
        }),
      );
      return { status: 200, body: reply };
    },
  );
}

const DEFAULT_TIMEOUT_MS = 25_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 28_000;

/** Reads `PLANNING_RUNTIME_ARN` and `HELPER_AGENT_TIMEOUT_MS` on first use. */
export function createHelperAgentFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): HelperAgent {
  const raw = env['HELPER_AGENT_TIMEOUT_MS'];
  const parsed = raw === undefined || raw === '' ? DEFAULT_TIMEOUT_MS : Number(raw);
  const timeoutMs = Number.isInteger(parsed)
    ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, parsed))
    : DEFAULT_TIMEOUT_MS;
  return new AgentCoreHelperAgent({
    client: createAgentCoreRuntimeClient(),
    runtimeArn: requireEnv(env, 'PLANNING_RUNTIME_ARN'),
    timeoutMs,
  });
}

let cached: HelperAgent | undefined;
/** The agent is built on the first request, so importing the module needs no environment. */
const lazyAgent: HelperAgent = {
  chat: (call, request) => (cached ??= createHelperAgentFromEnv()).chat(call, request),
  listMemory: (call, request) => (cached ??= createHelperAgentFromEnv()).listMemory(call, request),
  clearMemory: (call, request) =>
    (cached ??= createHelperAgentFromEnv()).clearMemory(call, request),
  writeMemory: (call, request) =>
    (cached ??= createHelperAgentFromEnv()).writeMemory(call, request),
};

export const helperChatRoute = makeHelperChatRoute(lazyAgent);
export const helperMemoryListRoute = makeHelperMemoryListRoute(lazyAgent);
export const helperMemoryClearRoute = makeHelperMemoryClearRoute(lazyAgent);

export const recommendationRoutes = makeRecommendationRoutes(
  productionRecommendationOptions((db) => awsGatewayFromEnv(db), lazyAgent),
);

export const handler = createDispatcher(
  {
    [HELPER_CHAT_ROUTE]: helperChatRoute,
    [HELPER_MEMORY_LIST_ROUTE]: helperMemoryListRoute,
    [HELPER_MEMORY_CLEAR_ROUTE]: helperMemoryClearRoute,
    ...recommendationRoutes,
  },
  createHelperComponentDeps,
);
