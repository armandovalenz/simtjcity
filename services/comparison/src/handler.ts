// Lambda entry (Requirements 6.8, 12.1, 12.3, 12.4). Route dispatch for the three
// endpoints of `COMPARISON_ENDPOINT_PERMISSIONS` only; there is no PUT, PATCH or DELETE.
// Only this module builds adapters from the environment, once per container. One
// `buildRequestLog` line per request. The Lambda request ID is the log `requestId` and
// never appears in an envelope.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { ID_PATTERNS, type FieldError, type Role } from '@simtj/contracts';
import { createRequestScope, type RequestScope } from './adapters/scope.js';
import { DynamoMetaStore } from './adapters/dynamodb.js';
import { S3BlobStore } from './adapters/s3.js';
import { createComparison } from './app/create-comparison.js';
import { errorOutcome } from './app/guard.js';
import { getComparison } from './app/get-comparison.js';
import { listComparisons } from './app/list-comparisons.js';
import { buildRequestLog, type RequestLog } from './app/log.js';
import type { LogExtras, ServiceOutcome } from './app/outcome.js';
import { parsePointer, pointerKey } from './app/pointer.js';
import type { BlobStore, Clock, IdSource, Logger, MetaStore } from './app/ports.js';
import { COMPARISON_ENDPOINT_PERMISSIONS, type ComparisonEndpoint } from './http/endpoints.js';
import { httpResponse, toErrorEnvelope, type HttpResponse } from './http/envelope.js';
import {
  resolveCorrelationId,
  runPipeline,
  type PipelineFailure,
  type PipelineRequest,
  type PrepareResult,
} from './http/pipeline.js';
import { validateCreateRequest } from './request/validate-create.js';

/** The slice of an API Gateway HTTP API (payload v2) event the handler reads. */
export interface APIGatewayProxyEventV2 {
  routeKey: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined> | undefined;
  pathParameters?: Record<string, string | undefined> | undefined;
  body?: string | undefined;
  isBase64Encoded?: boolean;
  requestContext: {
    requestId?: string;
    http?: { method?: string };
    authorizer?: { jwt?: { claims?: Record<string, unknown> } };
  };
}

export interface LambdaContext {
  awsRequestId?: string;
  getRemainingTimeInMillis?: () => number;
}

/** The route table. A test fails when it contains a PUT, PATCH or DELETE (6.8). */
export const ROUTE_TABLE: readonly ComparisonEndpoint[] = Object.freeze(
  Object.keys(COMPARISON_ENDPOINT_PERMISSIONS) as ComparisonEndpoint[],
);

export interface HandlerPorts {
  meta: MetaStore;
  blobs: BlobStore;
  clock: Clock;
  ids: IdSource;
  logger: Logger;
  /** Set per invocation; adapters read it. Absent for in-memory ports. */
  scope?: RequestScope;
  /** Milliseconds since an arbitrary origin, for `durationMs`. */
  now?: () => number;
}

const TIMEOUT_MARGIN_MS = 1000;

function isRoute(key: string): key is ComparisonEndpoint {
  return (ROUTE_TABLE as readonly string[]).includes(key);
}

function methodOf(endpoint: ComparisonEndpoint): 'GET' | 'POST' {
  return endpoint.startsWith('POST ') ? 'POST' : 'GET';
}

class TimeoutError extends Error {
  override readonly name = 'TimeoutError';
}

function withTimeout<T>(work: Promise<T>, ms: number | undefined, abort: () => void): Promise<T> {
  if (ms === undefined) return work;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        abort();
        reject(new TimeoutError('timeout'));
      },
      Math.max(0, ms),
    );
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error('failed'));
      },
    );
  });
}

function normalizeHeaders(
  headers: Record<string, string | undefined> | undefined,
): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
}

type Dispatch = {
  status: number;
  body: unknown;
  log: LogExtras;
  projectId?: string;
  callerSub?: string;
  callerRole: Role | null;
};

function fromFailure(f: PipelineFailure): Dispatch {
  return {
    status: f.status,
    body: f.envelope,
    log: f.failureCategory === undefined ? {} : { failureCategory: f.failureCategory },
    ...(f.projectId === undefined ? {} : { projectId: f.projectId }),
    ...(f.callerSub === undefined ? {} : { callerSub: f.callerSub }),
    callerRole: f.callerRole,
  };
}

function bodyOf(o: ServiceOutcome<unknown>): unknown {
  return 'envelope' in o ? o.envelope : o.body;
}

export function createHandler(
  ports: HandlerPorts,
): (event: APIGatewayProxyEventV2, context?: LambdaContext) => Promise<HttpResponse> {
  const now = ports.now ?? ((): number => performance.now());
  return async (event, context = {}) => {
    const started = now();
    const headers = normalizeHeaders(event.headers);
    // Step 1 happens here so a failure anywhere still returns the same ID.
    const correlationId = resolveCorrelationId(headers['x-correlation-id'], ports.ids);
    const requestId = context.awsRequestId ?? event.requestContext.requestId ?? 'unknown';
    const routeKey = event.routeKey;
    const abort = new AbortController();
    const remaining = context.getRemainingTimeInMillis?.();
    const budget = remaining === undefined ? undefined : remaining - TIMEOUT_MARGIN_MS;
    if (ports.scope !== undefined) ports.scope.signal = abort.signal;

    let dispatch: Dispatch;
    try {
      dispatch = await withTimeout(
        route(ports, event, headers, correlationId, routeKey),
        budget,
        () => {
          abort.abort();
        },
      );
    } catch (error) {
      const mapped = errorOutcome(error, correlationId);
      dispatch =
        mapped === null
          ? {
              status: 500,
              body: toErrorEnvelope('INTERNAL_ERROR', undefined, correlationId),
              log: {},
              callerRole: null,
            }
          : {
              status: mapped.status,
              body: bodyOf(mapped),
              log: mapped.log,
              callerRole: null,
            };
    }
    if (ports.scope !== undefined) ports.scope.signal = undefined;

    const line: RequestLog = buildRequestLog({
      requestId,
      correlationId,
      route: isRoute(routeKey) ? routeKey : 'POST /comparisons',
      durationMs: Math.round(now() - started),
      status: dispatch.status,
      callerRole: dispatch.callerRole,
      callerSub: dispatch.callerSub ?? 'UNAUTHENTICATED',
      ...(dispatch.projectId === undefined ? {} : { projectId: dispatch.projectId }),
      ...dispatch.log,
    });
    if (dispatch.status >= 500) ports.logger.error(line);
    else ports.logger.info(line);
    return httpResponse(dispatch.status, dispatch.body, correlationId);
  };
}

async function route(
  ports: HandlerPorts,
  event: APIGatewayProxyEventV2,
  headers: Record<string, string | undefined>,
  correlationId: string,
  routeKey: string,
): Promise<Dispatch> {
  if (!isRoute(routeKey)) {
    return {
      status: 404,
      body: toErrorEnvelope('NOT_FOUND', undefined, correlationId),
      log: {},
      callerRole: null,
    };
  }
  const request: PipelineRequest = {
    method: methodOf(routeKey),
    headers: { ...headers, 'x-correlation-id': correlationId },
    claims: event.requestContext.authorizer?.jwt?.claims,
    rawBody: event.body,
    isBase64Encoded: event.isBase64Encoded,
    pathParameters: event.pathParameters ?? {},
    query: event.queryStringParameters ?? {},
  };
  const deps = { meta: ports.meta, ids: ports.ids };

  switch (routeKey) {
    case 'POST /comparisons': {
      const piped = await runPipeline(deps, request, routeKey, (input) => {
        if (input.bodyNotJson || input.body === undefined) {
          return {
            ok: false,
            fieldErrors: [
              { path: '', code: 'INVALID_TYPE', message: 'The request body must be JSON.' },
            ],
          } satisfies PrepareResult<never>;
        }
        const v = validateCreateRequest(input.body);
        return v.ok
          ? { ok: true, value: v.request, projectId: v.request.projectId }
          : { ok: false, fieldErrors: v.fieldErrors };
      });
      if (!piped.ok) return fromFailure(piped);
      const out = await createComparison(
        { meta: ports.meta, blobs: ports.blobs, clock: ports.clock },
        { caller: piped.caller, request: piped.value, correlationId },
      );
      return {
        status: out.status,
        body: bodyOf(out),
        log: out.log,
        projectId: piped.projectId,
        callerSub: piped.caller.sub,
        callerRole: piped.caller.role,
      };
    }
    case 'GET /comparisons/{comparisonId}': {
      const piped = await runPipeline(deps, request, routeKey, async (input) => {
        const id = input.pathParameters['comparisonId'];
        if (id === undefined || !ID_PATTERNS.cmp.test(id)) {
          return { ok: false, fieldErrors: [invalidId('/comparisonId')] };
        }
        const item = await ports.meta.get('projects', pointerKey(id));
        if (item === null) return { ok: true, value: null, projectId: null };
        const pointer = parsePointer(item);
        return { ok: true, value: pointer, projectId: pointer.projectId };
      });
      if (!piped.ok) return fromFailure(piped);
      if (piped.value === null) {
        return fromFailure({
          ok: false,
          correlationId,
          status: 404,
          envelope: toErrorEnvelope('NOT_FOUND', undefined, correlationId),
          callerRole: piped.caller.role,
          callerSub: piped.caller.sub,
        });
      }
      const out = await getComparison(
        { blobs: ports.blobs },
        { pointer: piped.value, correlationId },
      );
      return {
        status: out.status,
        body: bodyOf(out),
        log: out.log,
        projectId: piped.projectId,
        callerSub: piped.caller.sub,
        callerRole: piped.caller.role,
      };
    }
    case 'GET /projects/{projectId}/comparisons': {
      const piped = await runPipeline(deps, request, routeKey, (input) => {
        const projectId = input.pathParameters['projectId'];
        if (projectId === undefined || !ID_PATTERNS.prj.test(projectId)) {
          return { ok: false, fieldErrors: [invalidId('/projectId')] };
        }
        return { ok: true, value: input.query['nextToken'], projectId };
      });
      if (!piped.ok) return fromFailure(piped);
      const out = await listComparisons(
        { meta: ports.meta },
        { projectId: piped.projectId, nextToken: piped.value, correlationId },
      );
      return {
        status: out.status,
        body: bodyOf(out),
        log: out.log,
        projectId: piped.projectId,
        callerSub: piped.caller.sub,
        callerRole: piped.caller.role,
      };
    }
  }
}

function invalidId(path: string): FieldError {
  return { path, code: 'INVALID_FORMAT', message: 'The identifier is not valid.' };
}

// --- Runtime wiring --------------------------------------------------------------------

function required(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`missing environment variable ${name}`);
  return value;
}

/** Builds the real ports from the Lambda environment. Not used by the unit tests. */
export function buildPortsFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): HandlerPorts {
  const scope = createRequestScope();
  return {
    meta: new DynamoMetaStore({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: required(env, 'PROJECTS_TABLE'),
      simulationsTable: required(env, 'SIMULATIONS_TABLE'),
      scope,
    }),
    blobs: new S3BlobStore({
      client: new S3Client({}),
      bucket: required(env, 'ARTIFACTS_BUCKET'),
      scope,
    }),
    clock: { nowIso: (): string => new Date().toISOString() },
    ids: { uuid: (): string => randomUUID() },
    logger: {
      info: (line): void => {
        console.log(JSON.stringify(line));
      },
      error: (line): void => {
        console.error(JSON.stringify(line));
      },
    },
    scope,
  };
}

let cached: ReturnType<typeof createHandler> | undefined;

/** The Lambda entry point. Adapters are built on the first call, once per container. */
export async function handler(
  event: APIGatewayProxyEventV2,
  context?: LambdaContext,
): Promise<HttpResponse> {
  cached ??= createHandler(buildPortsFromEnv());
  return cached(event, context);
}
