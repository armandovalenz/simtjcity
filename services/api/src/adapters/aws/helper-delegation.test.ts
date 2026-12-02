// The request Lambdas are FAKES here: nothing reaches AWS and nothing is evidence of the
// Python request code. The tests pin the event the gateway sends and how it reads the answer.
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DelegationGatewayError,
  type CreateEvaluationDelegation,
  type CreatePlanningDelegation,
} from '../../ports/helper-delegation.js';
import { createMemoryPorts } from '../memory/index.js';
import {
  AwsHelperDelegationGateway,
  AwsRouteInvoker,
  type RouteEvent,
  type RouteInvoker,
  type RouteResponse,
} from './helper-delegation.js';

const PROJECT = 'prj-01aaaa';
const SUB = '22222222-2222-4222-8222-222222222222';
const CORR = '77777777-7777-4777-8777-777777777777';
const REQ = 'req-0123456789abcdef0123456789abcdef01234567';
const NEW_REQ = 'req-01newrequest';
const T = '2026-01-01T00:00:00.000Z';

const run = (runId: string, over: Record<string, unknown> = {}) => ({
  schemaVersion: '1.0.0',
  runId,
  projectId: PROJECT,
  scenarioId: 'scn-01aaaa',
  scenarioVersionId: 'v000001',
  networkRevisionId: 'net-01aaaa',
  demandRevisionId: 'demand-01aaaa',
  seed: 1,
  durationSeconds: 600,
  status: 'RUNNING',
  idempotencyKey: 'idem-0123456789abcdef',
  correlationId: CORR,
  createdBy: SUB,
  createdAt: T,
  updatedAt: T,
  ...over,
});
const succeeded = (runId: string, over: Record<string, unknown> = {}) =>
  run(runId, {
    status: 'SUCCEEDED',
    resultManifestS3Key: `projects/${PROJECT}/runs/${runId}/outputs/manifest.json`,
    runFingerprint: `sha256:${'a'.repeat(64)}`,
    ...over,
  });

class FakeRoutes implements RouteInvoker {
  readonly calls: { functionName: string; event: RouteEvent }[] = [];
  answer: RouteResponse | Error = { statusCode: 202, body: JSON.stringify({ requestId: NEW_REQ }) };
  invokeRoute(functionName: string, event: RouteEvent): Promise<RouteResponse> {
    this.calls.push({ functionName, event });
    return this.answer instanceof Error
      ? Promise.reject(this.answer)
      : Promise.resolve(this.answer);
  }
}

function setup() {
  const ports = createMemoryPorts();
  const routes = new FakeRoutes();
  const gateway = new AwsHelperDelegationGateway({
    db: ports.db,
    routes,
    planningApiFunction: 'planning-api',
    evaluationApiFunction: 'evaluation-api',
  });
  return { ports, routes, gateway };
}

const planning: CreatePlanningDelegation = {
  requestId: REQ,
  projectId: PROJECT,
  callerSub: SUB,
  scenarioId: 'scn-01aaaa',
  areaId: 'area-01aaaa',
  scenarioVersionId: 'v000001',
  goal: 'reduce_travel_time',
  locale: 'en-US',
  note: 'Focus on the centre.',
  correlationId: CORR,
  callerRole: 'simtj-scenario-admin',
  accessToken: 'opaque-token',
};
const evaluation: CreateEvaluationDelegation = {
  requestId: REQ,
  projectId: PROJECT,
  callerSub: SUB,
  baselineRunId: 'run-01aaaa',
  comparisonRunIds: ['run-01bbbb'],
  locale: 'es-MX',
  correlationId: CORR,
  callerRole: 'simtj-scenario-admin',
  accessToken: 'opaque-token',
};

async function putRun(
  ports: ReturnType<typeof createMemoryPorts>,
  body: Record<string, unknown>,
): Promise<void> {
  const runId = String(body['runId']);
  await ports.db.transact([
    {
      kind: 'put',
      table: 'simulations',
      item: {
        ...body,
        PK: `RUN#${runId}`,
        SK: 'META',
        GSI1PK: `SCENARIO#${String(body['scenarioId'])}`,
        GSI1SK: `STARTED#${String(body['createdAt'])}#${runId}`,
      },
    },
  ]);
}

describe('AwsHelperDelegationGateway reads', () => {
  it('lists the runs of a scenario and only those of the project', async () => {
    const { ports, gateway } = setup();
    await putRun(ports, run('run-01aaaa'));
    await putRun(ports, succeeded('run-01bbbb'));
    await putRun(ports, run('run-01cccc', { projectId: 'prj-01other' }));
    await putRun(ports, run('run-01dddd', { scenarioId: 'scn-01other' }));
    const runs = await gateway.listScenarioRuns(PROJECT, 'scn-01aaaa');
    expect(runs.map((r) => [r.runId, r.status]).sort()).toEqual([
      ['run-01aaaa', 'RUNNING'],
      ['run-01bbbb', 'SUCCEEDED'],
    ]);
    expect(runs[0]).toMatchObject({
      scenarioVersionId: 'v000001',
      networkRevisionId: 'net-01aaaa',
    });
  });

  it('fails the read (so the stage is UNKNOWN) when a stored run breaks its contract', async () => {
    const { ports, gateway } = setup();
    await putRun(ports, { ...run('run-01aaaa'), seed: 'not a number' });
    await expect(gateway.listScenarioRuns(PROJECT, 'scn-01aaaa')).rejects.toThrow();
  });

  it('gets runs by id, with their scenario, and skips other projects and missing ids', async () => {
    const { ports, gateway } = setup();
    await putRun(ports, succeeded('run-01aaaa'));
    await putRun(ports, succeeded('run-01bbbb', { projectId: 'prj-01other' }));
    const found = await gateway.getRuns(PROJECT, ['run-01aaaa', 'run-01bbbb', 'run-01zzzz']);
    expect(found).toEqual([
      {
        runId: 'run-01aaaa',
        status: 'SUCCEEDED',
        scenarioId: 'scn-01aaaa',
        scenarioVersionId: 'v000001',
        networkRevisionId: 'net-01aaaa',
      },
    ]);
  });

  const pointer = (id: string, projectId = PROJECT) => ({
    PK: `COMPARISON#${id}`,
    SK: 'META',
    GSI1PK: `PROJECT#${projectId}#COMPARISONS`,
    GSI1SK: `CREATED#${T}#${id}`,
    comparisonId: id,
    projectId,
    baselineRunId: 'run-01aaaa',
    comparisonRunIds: ['run-01bbbb'],
  });

  it('reads the run ids of a comparison of this project only', async () => {
    const { ports, gateway } = setup();
    await ports.db.put(pointer('cmp-01aaaa'));
    await ports.db.put(pointer('cmp-01bbbb', 'prj-01other'));
    expect(await gateway.getComparisonRunIds(PROJECT, 'cmp-01aaaa')).toEqual([
      'run-01aaaa',
      'run-01bbbb',
    ]);
    expect(await gateway.getComparisonRunIds(PROJECT, 'cmp-01bbbb')).toBeNull();
    expect(await gateway.getComparisonRunIds(PROJECT, 'cmp-01zzzz')).toBeNull();
  });

  it('finds a report for exactly this set of runs, in any order', async () => {
    const { ports, gateway } = setup();
    await ports.db.put(pointer('cmp-01aaaa'));
    expect(await gateway.hasEvaluationReport(PROJECT, ['run-01bbbb', 'run-01aaaa'])).toBe(false);
    await ports.db.put({
      PK: 'EVALKEY#cmp-01aaaa',
      SK: 'LIST#9999999999999#req-01aaaa',
      projectId: PROJECT,
    });
    expect(await gateway.hasEvaluationReport(PROJECT, ['run-01bbbb', 'run-01aaaa'])).toBe(true);
    expect(await gateway.hasEvaluationReport(PROJECT, ['run-01aaaa'])).toBe(false);
    expect(await gateway.hasEvaluationReport(PROJECT, ['run-01aaaa', 'run-01cccc'])).toBe(false);
  });

  it('does not count the evaluation key item as a report', async () => {
    const { ports, gateway } = setup();
    await ports.db.put(pointer('cmp-01aaaa'));
    await ports.db.put({ PK: 'EVALKEY#cmp-01aaaa', SK: 'KEY#abc', projectId: PROJECT });
    expect(await gateway.hasEvaluationReport(PROJECT, ['run-01aaaa', 'run-01bbbb'])).toBe(false);
  });
});

describe('AwsHelperDelegationGateway planning request', () => {
  it('invokes the planning Lambda as the caller with the turn id as Idempotency-Key', async () => {
    const { gateway, routes } = setup();
    const out = await gateway.createPlanningRequest(planning);
    expect(out).toEqual({ requestId: NEW_REQ, created: true });
    const [call] = routes.calls;
    expect(call?.functionName).toBe('planning-api');
    const event = call?.event;
    expect(event?.routeKey).toBe('POST /projects/{projectId}/ai/planning-requests');
    expect(event?.pathParameters).toEqual({ projectId: PROJECT });
    expect(event?.headers).toMatchObject({
      authorization: 'Bearer opaque-token',
      'idempotency-key': REQ,
      'x-correlation-id': CORR,
    });
    expect(event?.requestContext.authorizer.jwt.claims).toEqual({
      sub: SUB,
      'cognito:groups': ['simtj-scenario-admin'],
    });
    expect(JSON.parse(event?.body ?? '')).toEqual({
      scenarioId: 'scn-01aaaa',
      areaId: 'area-01aaaa',
      sourceScenarioVersionId: 'v000001',
      goal: 'reduce_travel_time',
      locale: 'en-US',
      note: 'Focus on the centre.',
    });
  });

  it('sends the source request id only when the plan comes from a stored recommendation', async () => {
    const { gateway, routes } = setup();
    await gateway.createPlanningRequest(planning);
    await gateway.createPlanningRequest({ ...planning, sourceRequestId: 'req-01source' });
    expect(JSON.parse(routes.calls[0]?.event.body ?? '')).not.toHaveProperty('sourceRequestId');
    expect(JSON.parse(routes.calls[1]?.event.body ?? '')).toMatchObject({
      sourceRequestId: 'req-01source',
    });
  });

  it('omits an absent note and says the planning Lambda counts the daily limit', async () => {
    const { gateway, routes } = setup();
    const rest = { ...planning };
    delete (rest as { note?: string }).note;
    await gateway.createPlanningRequest(rest);
    expect(JSON.parse(routes.calls[0]?.event.body ?? '')).not.toHaveProperty('note');
    expect(gateway.enforcesDailyLimit).toBe(true);
  });

  it.each([
    [401, 'NOT_ALLOWED'],
    [403, 'NOT_ALLOWED'],
    [400, 'INVALID'],
    [404, 'INVALID'],
    [409, 'INVALID'],
    [413, 'INVALID'],
    [429, 'RATE_LIMITED'],
    [500, 'UNAVAILABLE'],
    [503, 'UNAVAILABLE'],
  ] as const)('maps HTTP %i to %s without reading the body', async (statusCode, kind) => {
    const { gateway, routes } = setup();
    routes.answer = { statusCode, body: '{"message":"internal detail"}' };
    const error = await gateway.createPlanningRequest(planning).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DelegationGatewayError);
    expect((error as DelegationGatewayError).kind).toBe(kind);
    expect((error as Error).message).not.toContain('internal detail');
  });

  it('treats an unreachable Lambda and an unreadable answer as unavailable', async () => {
    const { gateway, routes } = setup();
    routes.answer = new Error('arn:aws:lambda:secret');
    await expect(gateway.createPlanningRequest(planning)).rejects.toMatchObject({
      kind: 'UNAVAILABLE',
    });
    routes.answer = { statusCode: 202, body: 'not json' };
    await expect(gateway.createPlanningRequest(planning)).rejects.toMatchObject({
      kind: 'UNAVAILABLE',
    });
    routes.answer = { statusCode: 202, body: JSON.stringify({ requestId: 'nope' }) };
    await expect(gateway.createPlanningRequest(planning)).rejects.toMatchObject({
      kind: 'UNAVAILABLE',
    });
  });
});

describe('AwsHelperDelegationGateway evaluation request', () => {
  it('invokes the evaluation Lambda with the pair form', async () => {
    const { gateway, routes } = setup();
    const out = await gateway.createEvaluationRequest(evaluation);
    expect(out).toEqual({ requestId: NEW_REQ, created: true });
    expect(routes.calls[0]?.functionName).toBe('evaluation-api');
    expect(routes.calls[0]?.event.routeKey).toBe(
      'POST /projects/{projectId}/ai/evaluation-requests',
    );
    expect(JSON.parse(routes.calls[0]?.event.body ?? '')).toEqual({
      locale: 'es-MX',
      baselineRunId: 'run-01aaaa',
      comparisonRunIds: ['run-01bbbb'],
    });
  });

  it('sends the comparison form and the goal', async () => {
    const { gateway, routes } = setup();
    const rest = { ...evaluation } as {
      -readonly [K in keyof CreateEvaluationDelegation]?: unknown;
    };
    delete rest.baselineRunId;
    delete rest.comparisonRunIds;
    await gateway.createEvaluationRequest({
      ...(rest as unknown as CreateEvaluationDelegation),
      comparisonId: 'cmp-01aaaa',
      goal: 'reduce_waiting_time',
    });
    expect(JSON.parse(routes.calls[0]?.event.body ?? '')).toEqual({
      locale: 'es-MX',
      comparisonId: 'cmp-01aaaa',
      goal: 'reduce_waiting_time',
    });
  });

  it('reports a reused report (HTTP 200) as not newly created', async () => {
    const { gateway, routes } = setup();
    routes.answer = { statusCode: 200, body: JSON.stringify({ requestId: NEW_REQ }) };
    expect(await gateway.createEvaluationRequest(evaluation)).toEqual({
      requestId: NEW_REQ,
      created: false,
    });
  });
});

describe('AwsHelperDelegationGateway.readRequestView', () => {
  const caller = {
    sub: SUB,
    role: 'simtj-player',
    accessToken: 'opaque-token',
    correlationId: CORR,
  } as const;

  it('invokes the GET route of the right Lambda and returns the parsed view', async () => {
    const { gateway, routes } = setup();
    routes.answer = {
      statusCode: 200,
      body: JSON.stringify({ requestId: NEW_REQ, status: 'QUEUED' }),
    };
    const view = await gateway.readRequestView(PROJECT, 'evaluation', NEW_REQ, caller);
    expect(view).toEqual({ requestId: NEW_REQ, status: 'QUEUED' });
    expect(routes.calls[0]?.functionName).toBe('evaluation-api');
    expect(routes.calls[0]?.event.routeKey).toBe(
      'GET /projects/{projectId}/ai/evaluation-requests/{requestId}',
    );
    expect(routes.calls[0]?.event.pathParameters).toEqual({
      projectId: PROJECT,
      requestId: NEW_REQ,
    });
    expect(routes.calls[0]?.event.body).toBeUndefined();
    await gateway.readRequestView(PROJECT, 'planning', NEW_REQ, caller);
    expect(routes.calls[1]?.functionName).toBe('planning-api');
  });

  it('answers null for a request that is not there and maps other failures', async () => {
    const { gateway, routes } = setup();
    routes.answer = { statusCode: 404, body: '{}' };
    expect(await gateway.readRequestView(PROJECT, 'planning', NEW_REQ, caller)).toBeNull();
    routes.answer = { statusCode: 403, body: '{}' };
    await expect(
      gateway.readRequestView(PROJECT, 'planning', NEW_REQ, caller),
    ).rejects.toMatchObject({
      kind: 'NOT_ALLOWED',
    });
    routes.answer = { statusCode: 200, body: 'garbage' };
    await expect(
      gateway.readRequestView(PROJECT, 'planning', NEW_REQ, caller),
    ).rejects.toMatchObject({
      kind: 'UNAVAILABLE',
    });
  });
});

describe('AwsRouteInvoker', () => {
  const lambda = mockClient(LambdaClient);
  beforeEach(() => {
    lambda.reset();
  });
  const invoker = () => new AwsRouteInvoker(new LambdaClient({ region: 'us-west-2' }));
  const event = {
    version: '2.0',
    routeKey: 'GET /x',
    rawPath: '/x',
    headers: {},
    pathParameters: {},
    requestContext: { authorizer: { jwt: { claims: {} } } },
    isBase64Encoded: false,
  } as const;

  it('invokes synchronously and returns the status code and body', async () => {
    lambda.on(InvokeCommand).resolves({
      StatusCode: 200,
      Payload: new TextEncoder().encode(
        JSON.stringify({ statusCode: 202, body: '{"a":1}' }),
      ) as never,
    });
    expect(await invoker().invokeRoute('fn', event)).toEqual({ statusCode: 202, body: '{"a":1}' });
    const input = lambda.commandCalls(InvokeCommand)[0]?.args[0].input;
    expect(input?.FunctionName).toBe('fn');
    expect(input?.InvocationType).toBe('RequestResponse');
  });

  it('throws when the function errored or the answer is malformed', async () => {
    lambda.on(InvokeCommand).resolves({ StatusCode: 200, FunctionError: 'Unhandled' });
    await expect(invoker().invokeRoute('fn', event)).rejects.toThrow();
    lambda.reset();
    lambda.on(InvokeCommand).resolves({
      StatusCode: 200,
      Payload: new TextEncoder().encode('{"body":"x"}') as never,
    });
    await expect(invoker().invokeRoute('fn', event)).rejects.toThrow();
  });
});
