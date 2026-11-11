// Pure parts of the Http_Pipeline (steps 1 and 2): correlation ID and caller. Identity
// and role come from the verified JWT claims only; headers, query and body are never read
// for either (Requirements 1.9, 12.2, 15.3).
import {
  MAX_REQUEST_BODY_BYTES,
  resolveRole,
  UUID_PATTERN,
  type FieldError,
  type Role,
} from '@simtj/contracts';
import { decideAccess } from '../access/decide-access.js';
import type { ComparisonFailureCategory } from '../app/log.js';
import type { IdSource, MetaStore } from '../app/ports.js';
import { fromItem } from '../app/stored.js';
import type { ProjectId } from '../ids.js';
import type { ComparisonEndpoint } from './endpoints.js';
import { toErrorEnvelope, type EnvelopeBody } from './envelope.js';

/** Step 1: reuse the header only when it passes the contract UUID format. */
export function resolveCorrelationId(header: string | undefined, ids: IdSource): string {
  return header !== undefined && UUID_PATTERN.test(header) ? header : ids.uuid();
}

/** `cognito:groups` as an array of strings or as the API Gateway string form `"[a b]"`. */
export function parseGroups(claim: unknown): string[] {
  if (Array.isArray(claim)) return claim.filter((g): g is string => typeof g === 'string');
  if (typeof claim !== 'string') return [];
  const trimmed = claim.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner === '') return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.filter((g): g is string => typeof g === 'string');
    } catch {
      // Not JSON: fall through to the whitespace/comma form.
    }
    return inner.split(/[\s,]+/).filter((g) => g !== '');
  }
  return trimmed === '' ? [] : [trimmed];
}

export type Caller =
  { ok: true; sub: string; role: Role | null } | { ok: false; code: 'UNAUTHENTICATED' };

/** Step 2. A `null` role is kept for the route to answer 403 before any read. */
export function parseCaller(claims: Readonly<Record<string, unknown>> | undefined): Caller {
  const sub = claims?.['sub'];
  if (typeof sub !== 'string' || !UUID_PATTERN.test(sub)) {
    return { ok: false, code: 'UNAUTHENTICATED' };
  }
  return { ok: true, sub, role: resolveRole(parseGroups(claims?.['cognito:groups'])) };
}

// --- Steps 3 to 6 (Requirements 1.5, 1.6, 1.11, 1.12, 6.14, 13.3, 13.4) -----------------

/** The transport-neutral request the handler hands to the pipeline. */
export interface PipelineRequest {
  method: 'GET' | 'POST';
  /** Header names lower-cased. */
  headers: Readonly<Record<string, string | undefined>>;
  claims: Readonly<Record<string, unknown>> | undefined;
  rawBody?: string | undefined;
  isBase64Encoded?: boolean | undefined;
  pathParameters: Readonly<Record<string, string | undefined>>;
  query: Readonly<Record<string, string | undefined>>;
}

export interface PipelineDeps {
  meta: MetaStore;
  ids: IdSource;
}

/** Decoded byte length of a base64 string without decoding it. */
function base64ByteLength(text: string): number {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((text.length * 3) / 4) - padding);
}

export type BodyRead =
  { ok: true; text: string | undefined } | { ok: false; reason: 'TOO_LARGE' | 'NOT_UTF8' };

/**
 * Step 3: the raw length after base64 decoding is checked against
 * `MAX_REQUEST_BODY_BYTES` before anything is parsed (1.5).
 */
export function readBody(req: Pick<PipelineRequest, 'rawBody' | 'isBase64Encoded'>): BodyRead {
  const raw = req.rawBody;
  if (raw === undefined || raw === '') return { ok: true, text: undefined };
  const length =
    req.isBase64Encoded === true ? base64ByteLength(raw) : Buffer.byteLength(raw, 'utf8');
  if (length > MAX_REQUEST_BODY_BYTES) return { ok: false, reason: 'TOO_LARGE' };
  if (req.isBase64Encoded !== true) return { ok: true, text: raw };
  try {
    return {
      ok: true,
      text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(raw, 'base64')),
    };
  } catch {
    return { ok: false, reason: 'NOT_UTF8' };
  }
}

export interface Visibility {
  projectExists: boolean;
  isProjectMember: boolean;
}

/**
 * Step 5: two `GetItem` reads, `PROJECT#<p>/META` and, for non-Admin callers,
 * `PROJECT#<p>/MEMBER#<sub>`. A project with `deleting = true` counts as absent (geo X-19).
 * Nothing here reads `createdBy` (6.14).
 */
export async function loadVisibility(
  meta: MetaStore,
  projectId: ProjectId,
  caller: { sub: string; role: Role },
): Promise<Visibility> {
  const projectItem = await meta.get('projects', { PK: `PROJECT#${projectId}`, SK: 'META' });
  if (projectItem === null) return { projectExists: false, isProjectMember: false };
  const project = fromItem('Project', projectItem);
  if (project.deleting === true) return { projectExists: false, isProjectMember: false };
  if (caller.role === 'simtj-admin') return { projectExists: true, isProjectMember: false };
  const member = await meta.get('projects', {
    PK: `PROJECT#${projectId}`,
    SK: `MEMBER#${caller.sub}`,
  });
  return { projectExists: true, isProjectMember: member !== null };
}

/** What a route's step 4 returns: its parsed input and the project to authorize against. */
export type PrepareResult<T> =
  | {
      ok: true;
      value: T;
      /** `null` when the target does not exist (for example a missing pointer). */
      projectId: ProjectId | null;
    }
  | { ok: false; fieldErrors: FieldError[] };

export interface PrepareInput {
  /** Parsed JSON body of a POST; `undefined` for an empty body. */
  body: unknown;
  /** True when the body was present but is not JSON. */
  bodyNotJson: boolean;
  pathParameters: PipelineRequest['pathParameters'];
  query: PipelineRequest['query'];
}

export type PipelineFailure = {
  ok: false;
  correlationId: string;
  status: number;
  envelope: EnvelopeBody;
  callerSub?: string;
  callerRole: Role | null;
  projectId?: ProjectId;
  failureCategory?: ComparisonFailureCategory;
};

export type PipelineSuccess<T> = {
  ok: true;
  correlationId: string;
  caller: { sub: string; role: Role };
  projectId: ProjectId;
  isProjectMember: boolean;
  value: T;
};

/**
 * Steps 1 to 6 in order; the first failing step returns its envelope. Step 7 (route
 * logic) belongs to the caller.
 */
export async function runPipeline<T>(
  deps: PipelineDeps,
  req: PipelineRequest,
  endpoint: ComparisonEndpoint,
  prepare: (input: PrepareInput) => PrepareResult<T> | Promise<PrepareResult<T>>,
): Promise<PipelineSuccess<T> | PipelineFailure> {
  // 1. Correlation ID.
  const correlationId = resolveCorrelationId(req.headers['x-correlation-id'], deps.ids);
  const fail = (
    code: Parameters<typeof toErrorEnvelope>[0],
    status: number,
    extra: Partial<PipelineFailure> & { callerRole: Role | null },
    fieldErrors?: FieldError[],
  ): PipelineFailure => ({
    ok: false,
    correlationId,
    status,
    envelope: toErrorEnvelope(code, undefined, correlationId, fieldErrors),
    ...extra,
  });
  // 2. Caller. A null role is a 403 before any read.
  const caller = parseCaller(req.claims);
  if (!caller.ok) return fail('UNAUTHENTICATED', 401, { callerRole: null });
  if (caller.role === null) {
    return fail('FORBIDDEN', 403, {
      callerSub: caller.sub,
      callerRole: null,
      failureCategory: 'ACCESS_DENIED',
    });
  }
  const role = caller.role;
  const who = { callerSub: caller.sub, callerRole: role };
  // 3. Size, before any parse.
  let text: string | undefined;
  if (req.method === 'POST') {
    const body = readBody(req);
    if (!body.ok) {
      return body.reason === 'TOO_LARGE'
        ? fail('PAYLOAD_TOO_LARGE', 413, { ...who, failureCategory: 'REQUEST_INVALID' })
        : fail('VALIDATION_ERROR', 400, { ...who, failureCategory: 'REQUEST_INVALID' }, [
            { path: '', code: 'INVALID_TYPE', message: 'The request body must be UTF-8 JSON.' },
          ]);
    }
    text = body.text;
  }
  // 4. Parse and structure.
  let parsedBody: unknown;
  let bodyNotJson = false;
  if (text !== undefined) {
    try {
      parsedBody = JSON.parse(text) as unknown;
    } catch {
      bodyNotJson = true;
    }
  }
  const prepared = await prepare({
    body: parsedBody,
    bodyNotJson,
    pathParameters: req.pathParameters,
    query: req.query,
  });
  if (!prepared.ok) {
    return fail(
      'VALIDATION_ERROR',
      400,
      { ...who, failureCategory: 'REQUEST_INVALID' },
      prepared.fieldErrors,
    );
  }
  // 5. Visibility.
  if (prepared.projectId === null) {
    return fail('NOT_FOUND', 404, { ...who, failureCategory: 'ACCESS_DENIED' });
  }
  const projectId = prepared.projectId;
  const visibility = await loadVisibility(deps.meta, projectId, { sub: caller.sub, role });
  // 5 and 6. A missing project and a non-member are both 404; a missing grant is 403.
  const decision = decideAccess({
    endpoint,
    role,
    targetExists: visibility.projectExists,
    isProjectMember: visibility.isProjectMember,
  });
  if (!decision.allow) {
    return fail(decision.code, decision.code === 'NOT_FOUND' ? 404 : 403, {
      ...who,
      projectId,
      failureCategory: 'ACCESS_DENIED',
    });
  }
  return {
    ok: true,
    correlationId,
    caller: { sub: caller.sub, role },
    projectId,
    isProjectMember: visibility.isProjectMember,
    value: prepared.value,
  };
}
