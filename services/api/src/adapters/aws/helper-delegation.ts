// Production `HelperDelegationGateway` (spin-agent-delegation task 2.5).
//
// Reads (runs, comparisons, reports) come straight from the tables through the `Db` port.
// Creating a planning or evaluation request does NOT copy the Python admission code. Both
// admissions are more than an item put: planning counts the daily AI limit, hands the
// worker an access token and writes an idempotency record in one transaction; evaluation
// also calls the comparison service for the pair form and derives an Evaluation_Key from
// the agent's prompt and tool-set versions. Re-implementing that here would fork two
// owners' rules. Instead the Helper_API invokes the two existing request Lambdas with an
// API Gateway HTTP API (payload v2) event, as the caller:
//   - the claims are `sub` and `cognito:groups` of the caller the pipeline already
//     verified, and the caller's bearer token is forwarded for the worker;
//   - the `Idempotency-Key` is the request id derived from the chat turn, so a retry of the
//     turn names the same request.
// The request Lambdas keep every check they have (access, validation, counter, project not
// deleting, idempotency), so a refusal here is their refusal, mapped to a failure kind.
import { InvokeCommand, type LambdaClient } from '@aws-sdk/client-lambda';
import { ID_SCHEMAS, type Role } from '@simtj/contracts';
import { tagAwsErrors } from '../../log/failure.js';
import type { Db } from '../../ports/db.js';
import {
  DelegationGatewayError,
  type CreateEvaluationDelegation,
  type CreatePlanningDelegation,
  type CreatedDelegationRequest,
  type DelegationGatewayFailure,
  type DelegationReadCaller,
  type DelegationRun,
  type DelegationScenarioRun,
  type HelperDelegationGateway,
} from '../../ports/helper-delegation.js';
import type { Item } from '../../ports/types.js';
import { fromItem } from '../../store/items.js';

/** An API Gateway HTTP API (payload v2) event, the part the request Lambdas read. */
export interface RouteEvent {
  readonly version: '2.0';
  readonly routeKey: string;
  readonly rawPath: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly pathParameters: Readonly<Record<string, string>>;
  readonly requestContext: {
    readonly authorizer: {
      readonly jwt: { readonly claims: Readonly<Record<string, string | readonly string[]>> };
    };
  };
  readonly body?: string;
  readonly isBase64Encoded: false;
}

export interface RouteResponse {
  readonly statusCode: number;
  readonly body: string;
}

/** Calls one request Lambda and returns its HTTP-shaped answer. Throws when it cannot. */
export interface RouteInvoker {
  invokeRoute(functionName: string, event: RouteEvent): Promise<RouteResponse>;
}

/** Synchronous Lambda invoke (`RequestResponse`) of a request Lambda. */
export class AwsRouteInvoker implements RouteInvoker {
  constructor(private readonly client: LambdaClient) {
    tagAwsErrors(client);
  }

  async invokeRoute(functionName: string, event: RouteEvent): Promise<RouteResponse> {
    const out = await this.client.send(
      new InvokeCommand({
        FunctionName: functionName,
        InvocationType: 'RequestResponse',
        Payload: new TextEncoder().encode(JSON.stringify(event)),
      }),
    );
    if (out.FunctionError !== undefined || out.Payload === undefined) {
      throw new Error('request Lambda failed');
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(out.Payload));
    if (typeof parsed !== 'object' || parsed === null) throw new Error('bad Lambda response');
    const { statusCode, body } = parsed as { statusCode?: unknown; body?: unknown };
    if (typeof statusCode !== 'number') throw new Error('bad Lambda response');
    return { statusCode, body: typeof body === 'string' ? body : '' };
  }
}

export interface AwsHelperDelegationGatewayOptions {
  readonly db: Db;
  readonly routes: RouteInvoker;
  /** `PLANNING_API_FUNCTION`: the planning request Lambda. */
  readonly planningApiFunction: string;
  /** `EVALUATION_API_FUNCTION`: the evaluation request Lambda. */
  readonly evaluationApiFunction: string;
}

const PAGE = 100;
/** At most this many pages of runs or comparisons are read; more is a failed read. */
const MAX_PAGES = 10;
const SORTED = (ids: readonly string[]): string => [...ids].sort().join(',');

/** The ways a request Lambda's HTTP status maps to a failure kind. */
function failureOfStatus(status: number): DelegationGatewayFailure {
  if (status === 401 || status === 403) return 'NOT_ALLOWED';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 400 || status === 404 || status === 409 || status === 413) return 'INVALID';
  return 'UNAVAILABLE';
}

function claimsOf(sub: string, role: Role) {
  return { sub, 'cognito:groups': [role] } as const;
}

function routeEvent(args: {
  readonly routeKey: string;
  readonly path: string;
  readonly projectId: string;
  readonly requestId?: string;
  readonly sub: string;
  readonly role: Role;
  readonly accessToken: string;
  readonly correlationId: string;
  readonly idempotencyKey?: string;
  readonly body?: object;
}): RouteEvent {
  return {
    version: '2.0',
    routeKey: args.routeKey,
    rawPath: args.path,
    headers: {
      authorization: `Bearer ${args.accessToken}`,
      'x-correlation-id': args.correlationId,
      ...(args.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(args.idempotencyKey === undefined ? {} : { 'idempotency-key': args.idempotencyKey }),
    },
    pathParameters: {
      projectId: args.projectId,
      ...(args.requestId === undefined ? {} : { requestId: args.requestId }),
    },
    requestContext: { authorizer: { jwt: { claims: claimsOf(args.sub, args.role) } } },
    ...(args.body === undefined ? {} : { body: JSON.stringify(args.body) }),
    isBase64Encoded: false,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export class AwsHelperDelegationGateway implements HelperDelegationGateway {
  /** The planning request Lambda counts the daily limit itself. */
  readonly enforcesDailyLimit = true;

  constructor(private readonly options: AwsHelperDelegationGatewayOptions) {}

  // --- reads -----------------------------------------------------------------

  async listScenarioRuns(projectId: string, scenarioId: string): Promise<readonly DelegationRun[]> {
    const runs: DelegationRun[] = [];
    let startKey: Awaited<ReturnType<Db['query']>>['lastKey'];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const out = await this.options.db.query({
        table: 'simulations',
        index: 'GSI1',
        pk: `SCENARIO#${scenarioId}`,
        forward: false,
        limit: PAGE,
        ...(startKey === undefined ? {} : { startKey }),
      });
      for (const item of out.items) {
        const run = this.runOf(projectId, item);
        if (run !== null) runs.push(run);
      }
      if (out.lastKey === undefined) return runs;
      startKey = out.lastKey;
    }
    // More runs than were read: the stage would be a guess, so the read fails.
    throw new Error('too many runs to derive the stage');
  }

  async getRuns(
    projectId: string,
    runIds: readonly string[],
  ): Promise<readonly DelegationScenarioRun[]> {
    const found: DelegationScenarioRun[] = [];
    for (const runId of runIds) {
      const item = await this.options.db.get(
        { PK: `RUN#${runId}`, SK: 'META' },
        { table: 'simulations', consistent: true },
      );
      const run = item === null ? null : this.runOf(projectId, item);
      if (run !== null) found.push(run);
    }
    return found;
  }

  async getComparisonRunIds(
    projectId: string,
    comparisonId: string,
  ): Promise<readonly string[] | null> {
    const item = await this.options.db.get({ PK: `COMPARISON#${comparisonId}`, SK: 'META' });
    return item === null ? null : this.comparisonRuns(projectId, item);
  }

  async hasEvaluationReport(projectId: string, runIds: readonly string[]): Promise<boolean> {
    const wanted = SORTED(runIds);
    let startKey: Awaited<ReturnType<Db['query']>>['lastKey'];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const out = await this.options.db.query({
        index: 'GSI1',
        pk: `PROJECT#${projectId}#COMPARISONS`,
        forward: false,
        limit: PAGE,
        ...(startKey === undefined ? {} : { startKey }),
      });
      for (const item of out.items) {
        const ids = this.comparisonRuns(projectId, item);
        if (ids === null || SORTED(ids) !== wanted) continue;
        const reports = await this.options.db.query({
          pk: `EVALKEY#${String(item['comparisonId'])}`,
          skBeginsWith: 'LIST#',
          forward: true,
          limit: 1,
        });
        if (reports.items.length > 0) return true;
      }
      if (out.lastKey === undefined) return false;
      startKey = out.lastKey;
    }
    return false;
  }

  private runOf(projectId: string, item: Item): DelegationScenarioRun | null {
    const run = fromItem('Run', item);
    if (run.projectId !== projectId) return null;
    return {
      runId: run.runId,
      status: run.status,
      scenarioId: run.scenarioId,
      scenarioVersionId: run.scenarioVersionId,
      networkRevisionId: run.networkRevisionId,
    };
  }

  private comparisonRuns(projectId: string, item: Item): readonly string[] | null {
    const baseline: unknown = item['baselineRunId'];
    const others: unknown = item['comparisonRunIds'];
    if (item['projectId'] !== projectId || typeof baseline !== 'string') return null;
    if (!Array.isArray(others) || !others.every((id) => typeof id === 'string')) return null;
    return [baseline, ...others];
  }

  // --- creation through the request Lambdas -----------------------------------

  async createPlanningRequest(input: CreatePlanningDelegation): Promise<CreatedDelegationRequest> {
    const response = await this.call(
      this.options.planningApiFunction,
      routeEvent({
        routeKey: 'POST /projects/{projectId}/ai/planning-requests',
        path: `/projects/${input.projectId}/ai/planning-requests`,
        projectId: input.projectId,
        sub: input.callerSub,
        role: input.callerRole,
        accessToken: input.accessToken,
        correlationId: input.correlationId,
        idempotencyKey: input.requestId,
        body: {
          scenarioId: input.scenarioId,
          areaId: input.areaId,
          sourceScenarioVersionId: input.scenarioVersionId,
          goal: input.goal,
          locale: input.locale,
          ...(input.note === undefined ? {} : { note: input.note }),
          ...(input.sourceRequestId === undefined
            ? {}
            : { sourceRequestId: input.sourceRequestId }),
        },
      }),
    );
    return this.accepted(response);
  }

  async createEvaluationRequest(
    input: CreateEvaluationDelegation,
  ): Promise<CreatedDelegationRequest> {
    const response = await this.call(
      this.options.evaluationApiFunction,
      routeEvent({
        routeKey: 'POST /projects/{projectId}/ai/evaluation-requests',
        path: `/projects/${input.projectId}/ai/evaluation-requests`,
        projectId: input.projectId,
        sub: input.callerSub,
        role: input.callerRole,
        accessToken: input.accessToken,
        correlationId: input.correlationId,
        idempotencyKey: input.requestId,
        body: {
          locale: input.locale,
          ...(input.comparisonId === undefined ? {} : { comparisonId: input.comparisonId }),
          ...(input.baselineRunId === undefined ? {} : { baselineRunId: input.baselineRunId }),
          ...(input.comparisonRunIds === undefined
            ? {}
            : { comparisonRunIds: input.comparisonRunIds }),
          ...(input.goal === undefined ? {} : { goal: input.goal }),
        },
      }),
    );
    return this.accepted(response);
  }

  async readRequestView(
    projectId: string,
    target: 'planning' | 'evaluation',
    requestId: string,
    caller: DelegationReadCaller,
  ): Promise<unknown> {
    const segment = target === 'planning' ? 'planning-requests' : 'evaluation-requests';
    const response = await this.call(
      target === 'planning' ? this.options.planningApiFunction : this.options.evaluationApiFunction,
      routeEvent({
        routeKey: `GET /projects/{projectId}/ai/${segment}/{requestId}`,
        path: `/projects/${projectId}/ai/${segment}/${requestId}`,
        projectId,
        requestId,
        sub: caller.sub,
        role: caller.role,
        accessToken: caller.accessToken,
        correlationId: caller.correlationId,
      }),
      true,
    );
    if (response.statusCode === 404) return null;
    const view = parseJson(response.body);
    if (view === undefined) throw new DelegationGatewayError('UNAVAILABLE');
    return view;
  }

  private async call(
    functionName: string,
    event: RouteEvent,
    allowNotFound = false,
  ): Promise<RouteResponse> {
    let response: RouteResponse;
    try {
      response = await this.options.routes.invokeRoute(functionName, event);
    } catch {
      throw new DelegationGatewayError('UNAVAILABLE');
    }
    if (response.statusCode === 200 || response.statusCode === 202) return response;
    if (allowNotFound && response.statusCode === 404) return response;
    throw new DelegationGatewayError(failureOfStatus(response.statusCode));
  }

  /** 202 is a new request; 200 is a report reused for the same comparison (EA-2). */
  private accepted(response: RouteResponse): CreatedDelegationRequest {
    const body = parseJson(response.body);
    const requestId =
      typeof body === 'object' && body !== null
        ? ID_SCHEMAS.req.safeParse((body as { requestId?: unknown }).requestId)
        : undefined;
    if (requestId?.success !== true) throw new DelegationGatewayError('UNAVAILABLE');
    return { requestId: requestId.data, created: response.statusCode === 202 };
  }
}
