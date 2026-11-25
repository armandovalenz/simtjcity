// Http_Pipeline (design "HTTP request pipeline", stages 1 to 10). Every Lambda
// route is `route(spec, handler)`; the stage order fixes the error precedence,
// including 404 before 403 (6.7, 6.8).
import {
  ERROR_CODE_TABLE,
  authorize,
  parseContract,
  type ContractName,
  type ContractOf,
  type ErrorCode,
  type FieldError,
  type Permission,
  type Role,
  FIELD_ERROR_MESSAGES,
} from '@simtj/contracts';
import { decideAccess } from '../access/decide-access.js';
import { loadProjectAccess } from '../access/project-access.js';
import { decideIdempotency, requestHash, type ReservedIds } from '../idempotency/gate.js';
import {
  acquireLock,
  completeIdempotency,
  loadIdempotencyRecord,
  saveReservedIds,
} from '../idempotency/store.js';
import type {
  Blob,
  Clock,
  CognitoPort,
  Db,
  Ids,
  Invoker,
  Jobs,
  Logger,
  Params,
} from '../ports/index.js';
import { describeFailure, type FailureFields } from '../log/failure.js';
import type { LogFields } from '../ports/logger.js';
import { parseJsonBody, readIdempotencyKey, readRawBody } from './body.js';
import { resolveCaller, type Caller } from './caller.js';
import { resolveCorrelationId } from './correlation.js';
import { DomainError } from './errors.js';
import { findIdentityFields } from './identity-fields.js';
import { emptyResponse, errorResponse, jsonResponse, type HttpResult } from './response.js';

/** The subset of `APIGatewayProxyEventV2` this pipeline reads. */
export interface ApiEvent {
  /** API Gateway HTTP API route key, such as `GET /projects/{projectId}`. */
  readonly routeKey?: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly pathParameters?: Readonly<Record<string, string | undefined>>;
  readonly queryStringParameters?: Readonly<Record<string, string | undefined>>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
  readonly requestContext?: {
    readonly requestId?: string;
    readonly authorizer?: {
      readonly jwt?: { readonly claims?: Readonly<Record<string, unknown>> };
    };
  };
}

/** The subset of `APIGatewayProxyStructuredResultV2` this pipeline returns. */
export type ApiResult = HttpResult;

/** Everything a handler may touch: the ports of the service. */
export interface Deps {
  readonly db: Db;
  readonly blob: Blob;
  readonly jobs: Jobs;
  readonly invoker: Invoker;
  readonly params: Params;
  readonly cognito: CognitoPort;
  readonly clock: Clock;
  readonly ids: Ids;
  readonly logger: Logger;
}

/** A path parameter validator, structurally a Zod schema. */
export interface PathParamValidator<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}
export type PathParamSpec<P> = { readonly [K in keyof P]-?: PathParamValidator<P[K]> };

/** A response that carries no body, such as 204. */
export interface EmptyResponseSpec {
  readonly empty: true;
}
/**
 * A response checked by a schema that is not a registered Contract, such as a
 * page envelope `pageResponseSchema(ProjectSchema)` (see `api/page.ts`).
 */
export interface SchemaResponseSpec {
  readonly schema: {
    safeParse(value: unknown): { success: true; data: unknown } | { success: false };
  };
}
export type ResponseSpec = EmptyResponseSpec | SchemaResponseSpec;

export interface RouteSpec<P> {
  /** `'POST /projects/{projectId}/areas'`. */
  readonly routeKey: string;
  /** `'ROLE_ONLY'`: any resolved role passes and no project is read. */
  readonly permission: Permission | 'ROLE_ONLY';
  /** Stage 6 runs only for project-scoped routes; the path must hold `projectId`. */
  readonly projectScoped: boolean;
  /** POST routes: `Idempotency-Key` is required and the request is recorded. */
  readonly idempotent: boolean;
  readonly body?: ContractName;
  /**
   * Runs on the parsed JSON before the `body` contract check, so a body that needs
   * normalising (a lowercased email, 25.4) is still rejected before the
   * idempotency gate and any storage call (16.6).
   */
  readonly normalizeBody?: (raw: unknown) => unknown;
  readonly query?: ContractName;
  /**
   * Runs on the coerced query and the parsed path before the `query` contract check, for a
   * query contract that also names a path parameter (such as `projectId`).
   */
  normalizeQuery?(raw: Record<string, unknown>, path: P): unknown;
  readonly path: PathParamSpec<P>;
  /** Validated before return (16.2). */
  readonly response: ContractName | ResponseSpec;
  /** Allowlist bodies only: `role` is accepted at `/role` (6.17). */
  readonly allowRoleField?: boolean;
  /** `DELETE /projects/{projectId}` and `GET …/deletion` (29.3, 29.9). */
  readonly deletionVariant?: boolean;
  /**
   * Allowlist `POST` routes (25.21): a 2xx response body holds an email, and the
   * Idempotency_Record lives in the Projects_Table, so the record keeps the status
   * only. A replay answers that status with an empty body.
   */
  readonly redactReplayBody?: boolean;
}

export interface IdempotencyContext {
  /** IDs a previous attempt reserved; empty on a fresh request (12.6). */
  readonly reserved: ReservedIds;
  readonly takeover: boolean;
  /** Stores the reserved IDs before any resource write. `false`: the lock was lost. */
  saveReserved(reserved: ReservedIds): Promise<boolean>;
}

export interface RequestContext<B, Q, P> {
  readonly caller: Caller;
  readonly correlationId: string;
  readonly requestId: string;
  readonly routeKey: string;
  readonly path: P;
  readonly query: Q;
  readonly body: B;
  readonly rawBody: Uint8Array;
  /** Request headers as received. A handler that forwards credentials reads `authorization`. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly idempotency: IdempotencyContext | null;
  readonly deps: Deps;
}

/** A handler's success. A failure is a thrown `DomainError`. */
export interface HandlerResult {
  /** 2xx. */
  readonly status: number;
  readonly body?: unknown;
}

export type RouteHandler<B, Q, P> = (ctx: RequestContext<B, Q, P>) => Promise<HandlerResult>;

const MAX_GATE_ATTEMPTS = 3;
const INVALID_FORMAT: FieldError['code'] = 'INVALID_FORMAT';

/** A body `ContractOf` when the spec names one, else `undefined`. */
type Parsed<N extends ContractName | undefined> = N extends ContractName
  ? ContractOf<N>
  : undefined;

/**
 * Builds the Lambda entry point of one route. Stages (design sequence diagram):
 * 1 correlation ID, 2 caller, 3 body size, 4 `Idempotency-Key` format, 5 path,
 * query and body contracts plus the identity-field scan, 6 project access,
 * 7 idempotency gate, 8 handler, 9 response contract, completion, 10 one log line.
 */
export function route<B = unknown, Q = unknown, P = Record<string, never>>(
  spec: RouteSpec<P>,
  handler: RouteHandler<B, Q, P>,
): (event: ApiEvent, deps: Deps) => Promise<ApiResult> {
  const entry = async (event: ApiEvent, deps: Deps): Promise<ApiResult> => {
    const startedAt = deps.clock.now().getTime();
    const correlationId = resolveCorrelationId(event.headers);
    const requestId = event.requestContext?.requestId ?? correlationId;
    const log: LogFields & { projectId?: string } = {};
    let result: ApiResult;
    let errorCode: string | undefined;
    let failure: FailureFields | undefined;
    try {
      const outcome = await run(spec, handler, event, deps, correlationId, requestId, log);
      result = outcome.result;
      errorCode = outcome.errorCode;
      failure = outcome.failure;
    } catch (error) {
      if (error instanceof DomainError) {
        errorCode = error.code;
        result = errorResponse(error.issues, correlationId, error.message);
        if (error.code === 'INTERNAL_ERROR') failure = describeFailure(error);
      } else {
        errorCode = 'INTERNAL_ERROR';
        result = errorResponse('INTERNAL_ERROR', correlationId);
        failure = describeFailure(error);
      }
    }
    writeLog(
      deps,
      spec.routeKey,
      requestId,
      correlationId,
      log,
      result,
      errorCode,
      startedAt,
      failure,
    );
    return result;
  };
  ROUTE_SPECS.set(entry, spec);
  return entry;
}

const ROUTE_SPECS = new WeakMap<object, RouteSpec<unknown>>();

/**
 * The spec a `route()` entry point was built from, or `undefined` for a function
 * that is not pipeline-wrapped. Read by the route registry checks (task 23.1).
 */
export function routeSpecOf(entry: object): RouteSpec<unknown> | undefined {
  return ROUTE_SPECS.get(entry);
}

interface Outcome {
  readonly result: ApiResult;
  readonly errorCode?: string;
  readonly failure?: FailureFields;
}

async function run<B, Q, P>(
  spec: RouteSpec<P>,
  handler: RouteHandler<B, Q, P>,
  event: ApiEvent,
  deps: Deps,
  correlationId: string,
  requestId: string,
  log: { projectId?: string },
): Promise<Outcome> {
  // 2. Caller: claims only, before any read (6.1 to 6.3).
  const caller = resolveCaller(event.requestContext?.authorizer?.jwt?.claims);

  // 3. Size, before JSON.parse (16.3).
  const rawBody = readRawBody(event.body, event.isBase64Encoded);

  // 4. Idempotency-Key format (12.1).
  const idempotencyKey = spec.idempotent ? readIdempotencyKey(event.headers) : null;

  // 5. Path, query and body contracts, and the identity-field scan.
  const path = parsePath(spec, event.pathParameters);
  const rawJson = parseJsonBody(rawBody);
  const query = coerceQuery(event.queryStringParameters);
  const identity = findIdentityFields(rawJson, query, event.headers, {
    allowRoleField: spec.allowRoleField === true,
  });
  if (identity.length > 0) throw new DomainError('VALIDATION_ERROR', identity);
  const parsedQuery =
    spec.query === undefined
      ? undefined
      : parseOrThrow(
          spec.query,
          spec.normalizeQuery === undefined ? query : spec.normalizeQuery(query, path),
        );
  const parsedBody =
    spec.body === undefined
      ? undefined
      : parseOrThrow(
          spec.body,
          spec.normalizeBody === undefined ? rawJson : spec.normalizeBody(rawJson),
        );

  // 6. Access.
  const projectId = (path as Record<string, unknown>)['projectId'];
  if (spec.projectScoped) {
    if (typeof projectId !== 'string')
      throw new TypeError('project-scoped route without projectId');
    log.projectId = projectId;
    await checkProjectAccess(spec, deps, caller, projectId);
  } else {
    checkRoleOnlyAccess(spec, caller.role);
  }

  // 7. Idempotency gate (POST only).
  let idempotency: IdempotencyContext | null = null;
  let lockExpiresAt = 0;
  if (idempotencyKey !== null) {
    const hash = requestHash(spec.routeKey, stringEntries(event.pathParameters), rawBody);
    const gate = await acquireIdempotency(deps, caller.sub, idempotencyKey, hash, correlationId);
    if (gate.kind === 'RESPOND') {
      return { result: gate.result };
    }
    lockExpiresAt = gate.lockExpiresAt;
    idempotency = {
      reserved: gate.reserved,
      takeover: gate.takeover,
      saveReserved: (reserved) =>
        saveReservedIds(deps.db, {
          sub: caller.sub,
          idempotencyKey,
          lockExpiresAt,
          reserved,
        }),
    };
  }

  // 8. Handler, 9. response contract.
  const settled = await runHandler(spec, handler, {
    caller,
    correlationId,
    requestId,
    routeKey: spec.routeKey,
    path,
    query: parsedQuery as Q,
    body: parsedBody as B,
    rawBody,
    headers: event.headers ?? {},
    idempotency,
    deps,
  });

  // Idempotency completion. A lost lock or a store failure never changes the response.
  if (idempotencyKey !== null) {
    try {
      await completeIdempotency(deps.db, {
        sub: caller.sub,
        idempotencyKey,
        lockExpiresAt,
        outcome: {
          status: settled.result.statusCode,
          body:
            spec.redactReplayBody === true && settled.result.statusCode < 300
              ? ''
              : (settled.result.body ?? ''),
          retryable: settled.retryable,
        },
      });
    } catch {
      // The record stays IN_PROGRESS and its lock expires; a retry takes it over.
    }
  }
  return {
    result: settled.result,
    ...(settled.errorCode === undefined ? {} : { errorCode: settled.errorCode }),
    ...(settled.failure === undefined ? {} : { failure: settled.failure }),
  };
}

function parsePath<P>(
  spec: RouteSpec<P>,
  raw: Readonly<Record<string, string | undefined>> | undefined,
): P {
  const out: Record<string, unknown> = {};
  const errors: FieldError[] = [];
  for (const [name, validator] of Object.entries<PathParamValidator<unknown>>(
    spec.path as Record<string, PathParamValidator<unknown>>,
  )) {
    const parsed = validator.safeParse(raw?.[name]);
    if (parsed.success) out[name] = parsed.data;
    else {
      errors.push({
        path: `/path/${name}`,
        code: INVALID_FORMAT,
        message: FIELD_ERROR_MESSAGES.INVALID_FORMAT,
      });
    }
  }
  if (errors.length > 0) throw new DomainError('VALIDATION_ERROR', errors);
  return out as P;
}

function stringEntries(
  raw: Readonly<Record<string, string | undefined>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (v !== undefined) out[k] = v;
  return out;
}

/** The query string arrives as text; `limit=20` becomes the number 20 (page.ts). */
function coerceQuery(
  raw: Readonly<Record<string, string | undefined>> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (v === undefined) continue;
    out[k] = k === 'limit' && /^[0-9]{1,9}$/.test(v) ? Number(v) : v;
  }
  return out;
}

function parseOrThrow<N extends ContractName>(name: N, input: unknown): Parsed<N> {
  const parsed = parseContract(name, input);
  if (!parsed.ok) throw new DomainError(parsed.issues.code, parsed.issues.fieldErrors);
  return parsed.value as Parsed<N>;
}

async function checkProjectAccess<P>(
  spec: RouteSpec<P>,
  deps: Deps,
  caller: Caller,
  projectId: string,
): Promise<void> {
  if (spec.permission === 'ROLE_ONLY')
    throw new TypeError('project-scoped route needs a Permission');
  const access = await loadProjectAccess(deps.db, {
    projectId,
    sub: caller.sub,
    role: caller.role,
    deletionVariant: spec.deletionVariant === true,
  });
  const decision = decideAccess({
    role: caller.role,
    permission: spec.permission,
    projectExists: access.projectExists,
    isMember: access.isMember,
  });
  if (decision.kind === 'DENY') throw new DomainError(decision.code);
}

/**
 * Non-project routes read no project item. `ROLE_ONLY` passes any resolved role.
 * A Permission (`admin.users.manage`) runs `authorize` with `isProjectMember`
 * false; any denial is 403, never 404, because there is no project to hide (25.2).
 */
function checkRoleOnlyAccess<P>(spec: RouteSpec<P>, role: Role): void {
  if (spec.permission === 'ROLE_ONLY') return;
  const result = authorize({
    role,
    permission: spec.permission,
    isProjectMember: false,
    isRunCreator: false,
  });
  if (!result.allowed) throw new DomainError('FORBIDDEN');
}

type Gate =
  | {
      readonly kind: 'RUN';
      readonly lockExpiresAt: number;
      readonly reserved: ReservedIds;
      readonly takeover: boolean;
    }
  | { readonly kind: 'RESPOND'; readonly result: ApiResult };

async function acquireIdempotency(
  deps: Deps,
  sub: string,
  idempotencyKey: string,
  hash: string,
  correlationId: string,
): Promise<Gate> {
  for (let attempt = 0; attempt < MAX_GATE_ATTEMPTS; attempt += 1) {
    const nowEpochS = Math.floor(deps.clock.now().getTime() / 1000);
    const existing = await loadIdempotencyRecord(deps.db, sub, idempotencyKey);
    const decision = decideIdempotency(existing, hash, nowEpochS);
    switch (decision.kind) {
      case 'REPLAY':
        return {
          kind: 'RESPOND',
          result: {
            ...emptyResponse(decision.status, correlationId),
            ...(decision.body === '' ? {} : { body: decision.body }),
          },
        };
      case 'CONFLICT':
        throw new DomainError('IDEMPOTENCY_CONFLICT');
      case 'BUSY':
        throw new DomainError('SERVICE_UNAVAILABLE');
      case 'PROCEED': {
        const acquired = await acquireLock(deps.db, {
          sub,
          idempotencyKey,
          requestHash: hash,
          nowEpochS,
          reserved: decision.reserved,
          observed: decision.takeover ? existing : null,
          takeover: decision.takeover,
        });
        if (acquired.acquired) {
          return {
            kind: 'RUN',
            lockExpiresAt: acquired.lockExpiresAt,
            reserved: decision.reserved,
            takeover: decision.takeover,
          };
        }
      }
    }
  }
  // Another request keeps winning the lock: tell the client to retry.
  throw new DomainError('SERVICE_UNAVAILABLE');
}

interface Settled {
  readonly result: ApiResult;
  readonly retryable: boolean;
  readonly errorCode?: string;
  readonly failure?: FailureFields;
}

async function runHandler<B, Q, P>(
  spec: RouteSpec<P>,
  handler: RouteHandler<B, Q, P>,
  ctx: RequestContext<B, Q, P>,
): Promise<Settled> {
  const { correlationId } = ctx;
  const fail = (
    code: ErrorCode,
    retryable: boolean,
    fields: readonly FieldError[] = [],
    message?: string,
  ): Settled => ({
    result: errorResponse({ code, fieldErrors: fields }, correlationId, message),
    retryable,
    errorCode: code,
  });
  const failInternal = (failure: FailureFields): Settled => ({
    ...fail('INTERNAL_ERROR', true),
    failure,
  });
  let outcome: HandlerResult;
  try {
    outcome = await handler(ctx);
  } catch (error) {
    if (error instanceof DomainError) {
      const settled = fail(
        error.code,
        ERROR_CODE_TABLE[error.code].retryable,
        error.fieldErrors,
        error.message,
      );
      return error.code === 'INTERNAL_ERROR'
        ? { ...settled, failure: describeFailure(error) }
        : settled;
    }
    // An unexpected failure may have left a partial write: let a retry converge.
    return failInternal(describeFailure(error));
  }
  if (outcome.status < 200 || outcome.status > 299) {
    ctx.deps.logger.log('error', 'response_contract.invalid', {
      correlationId,
      routeKey: spec.routeKey,
      errorCode: 'RESPONSE_CONTRACT',
    });
    return failInternal({ failureCategory: 'VALIDATION_INTERNAL' });
  }
  if (typeof spec.response !== 'string') {
    if ('schema' in spec.response) {
      const checked = spec.response.schema.safeParse(outcome.body);
      if (!checked.success) return contractFailure(ctx, spec, fail);
      return {
        result: jsonResponse(outcome.status, checked.data, correlationId),
        retryable: false,
      };
    }
    if (outcome.body !== undefined) return contractFailure(ctx, spec, fail);
    return { result: emptyResponse(outcome.status, correlationId), retryable: false };
  }
  const parsed = parseContract(spec.response, outcome.body);
  if (!parsed.ok) return contractFailure(ctx, spec, fail);
  return { result: jsonResponse(outcome.status, parsed.value, correlationId), retryable: false };
}

function contractFailure<B, Q, P>(
  ctx: RequestContext<B, Q, P>,
  spec: RouteSpec<P>,
  fail: (code: ErrorCode, retryable: boolean) => Settled,
): Settled {
  const settled = fail('INTERNAL_ERROR', true);
  ctx.deps.logger.log('error', 'response_contract.invalid', {
    requestId: ctx.requestId,
    correlationId: ctx.correlationId,
    routeKey: spec.routeKey,
    errorCode: 'RESPONSE_CONTRACT',
  });
  return { ...settled, failure: { failureCategory: 'VALIDATION_INTERNAL' } };
}

function writeLog(
  deps: Deps,
  routeKey: string,
  requestId: string,
  correlationId: string,
  scope: { projectId?: string },
  result: ApiResult,
  errorCode: string | undefined,
  startedAt: number,
  failure?: FailureFields,
): void {
  const status = result.statusCode;
  const fields: LogFields = {
    requestId,
    correlationId,
    routeKey,
    ...(scope.projectId === undefined ? {} : { projectId: scope.projectId }),
    durationMs: Math.max(0, deps.clock.now().getTime() - startedAt),
    outcome: String(status),
    ...(errorCode === undefined ? {} : { errorCode }),
    ...(failure === undefined ? {} : failure),
  };
  const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
  deps.logger.log(level, status >= 400 ? 'request.rejected' : 'request.completed', fields);
}
