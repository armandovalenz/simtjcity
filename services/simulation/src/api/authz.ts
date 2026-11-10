// Pipeline steps 2, 4, 5 and 6: Caller from the JWT claims only, project visibility read at
// request time, and the Authorize_Function with the endpoint's permission. `decideAccess` is
// pure and is the composition of steps 2, 5 and 6 (Requirements 18.1 to 18.14).
import {
  AUTHZ_REASON_ERROR_CODE,
  UuidSchema,
  authorize,
  isProjectDeleting,
  ROLES,
  type Permission,
  type Role,
} from '@simtj/contracts';
import { SimulationError } from '../errors/safe-error.js';
import type { Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';

export type Endpoint =
  | 'POST /runs'
  | 'GET /runs/{runId}'
  | 'GET /runs/{runId}/results'
  | 'POST /runs/{runId}/cancel'
  | 'GET /scenarios/{scenarioId}/runs';

/** The permission(s) of each endpoint. A list means any one of them grants access. */
export const ENDPOINT_PERMISSIONS: Readonly<Record<Endpoint, readonly Permission[]>> =
  Object.freeze({
    'POST /runs': ['run.create'],
    'GET /runs/{runId}': ['run.viewLive', 'run.replay'],
    'GET /runs/{runId}/results': ['run.replay'],
    'POST /runs/{runId}/cancel': ['run.cancel'],
    'GET /scenarios/{scenarioId}/runs': ['project.view'],
  });

export interface Caller {
  readonly sub: string;
  readonly role: Role;
}

// A single group name: no whitespace, comma, bracket or quote.
const SINGLE_GROUP_NAME = /^[^\s,[\]"']+$/;

/**
 * `cognito:groups` arrives as a JSON array, as the string `[a b]` (names split on
 * whitespace), as a JSON-encoded array string, or as one name. Anything else is `null`.
 */
export function parseGroupsClaim(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.every((v): v is string => typeof v === 'string') ? [...items] : null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    if (inner.startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) return null;
        const names: unknown[] = parsed;
        return names.every((v): v is string => typeof v === 'string') ? [...names] : null;
      } catch {
        return null;
      }
    }
    if (inner === '') return [];
    const names = inner.split(/\s+/);
    return names.every((n) => SINGLE_GROUP_NAME.test(n)) ? names : null;
  }
  return SINGLE_GROUP_NAME.test(text) ? [text] : null;
}

/**
 * Step 2 (18.1, 18.2): `sub` and `cognito:groups` from the verified claims only. The groups
 * must resolve to exactly one role in `ROLES`; anything else is 403 with nothing written.
 * Returns `role: null` for the denial log; `resolveCaller` throws on it.
 */
export function readClaims(claims: Readonly<Record<string, unknown>> | undefined): {
  sub: string | null;
  role: Role | null;
} {
  const sub = UuidSchema.safeParse(claims?.['sub']);
  const groups = parseGroupsClaim(claims?.['cognito:groups']);
  // Exactly one value, and it must be one of the four roles (18.2). `resolveRole` would pick
  // the highest of several, which is the behaviour this endpoint must not have.
  const only = groups?.length === 1 ? groups[0] : undefined;
  const role = ROLES.find((r) => r === only) ?? null;
  return { sub: sub.success ? sub.data : null, role };
}

export interface AccessInput {
  readonly endpoint: Endpoint;
  readonly role: Role | null;
  readonly projectExists: boolean;
  readonly isProjectMember: boolean;
  /** `run.createdBy === sub`; only matters for `ALLOW_IF_RUN_CREATOR` grants (18.9). */
  readonly isRunCreator: boolean;
}

export type AccessDecision =
  { readonly allow: true } | { readonly allow: false; readonly status: 403 | 404 };

/**
 * Steps 2, 5 and 6 in order: no role is 403; a project that does not exist (or is being
 * deleted) is 404; then `authorize` for the endpoint's permission(s). A non-member gets 404
 * with the same message as a missing project, a member without the grant gets 403.
 */
export function decideAccess(i: AccessInput): AccessDecision {
  if (i.role === null) return { allow: false, status: 403 };
  if (!i.projectExists) return { allow: false, status: 404 };
  let firstDenial: 403 | 404 = 403;
  let first = true;
  for (const permission of ENDPOINT_PERMISSIONS[i.endpoint]) {
    const result = authorize({
      role: i.role,
      permission,
      isProjectMember: i.isProjectMember,
      isRunCreator: i.isRunCreator,
    });
    if (result.allowed) return { allow: true };
    if (first) {
      firstDenial = AUTHZ_REASON_ERROR_CODE[result.reason] === 'NOT_FOUND' ? 404 : 403;
      first = false;
    }
  }
  return { allow: false, status: firstDenial };
}

export interface VisibleProject {
  readonly projectExists: boolean;
  readonly isProjectMember: boolean;
}

/**
 * Steps 4 and 5 reads, never cached (18.3): the Project item (`deleting = true` counts as
 * absent, geo X-19) and, for a non-Admin, the `MEMBER#<sub>` item.
 */
export async function loadVisibility(
  db: Db,
  args: { projectId: string; sub: string; role: Role },
): Promise<VisibleProject> {
  const project = await db.getItem(
    { PK: `PROJECT#${args.projectId}`, SK: 'META' },
    { consistent: true },
  );
  const projectExists =
    project !== undefined && !isProjectDeleting({ deleting: project['deleting'] === true });
  if (!projectExists) return { projectExists: false, isProjectMember: false };
  if (args.role === 'simtj-admin') return { projectExists: true, isProjectMember: false };
  const member = await db.getItem(
    { PK: `PROJECT#${args.projectId}`, SK: `MEMBER#${args.sub}` },
    { consistent: true },
  );
  return { projectExists: true, isProjectMember: member !== undefined };
}

export interface AuthorizeArgs {
  readonly endpoint: Endpoint;
  readonly routeKey: string;
  readonly requestId: string;
  readonly correlationId: string;
  readonly caller: Caller;
  readonly projectId: string;
  readonly isRunCreator: boolean;
}

/**
 * Steps 4 to 6 for a resolved project: throws `NOT_FOUND` (same message for a missing,
 * deleting or invisible project) or `FORBIDDEN`. A denial logs the role, the permission, the
 * route key and the status, and never a token or a `sub` (18.14).
 */
export async function authorizeProject(db: Db, log: Logger, args: AuthorizeArgs): Promise<void> {
  const visibility = await loadVisibility(db, {
    projectId: args.projectId,
    sub: args.caller.sub,
    role: args.caller.role,
  });
  const decision = decideAccess({
    endpoint: args.endpoint,
    role: args.caller.role,
    projectExists: visibility.projectExists,
    isProjectMember: visibility.isProjectMember,
    isRunCreator: args.isRunCreator,
  });
  if (decision.allow) return;
  logDenial(log, { ...args, role: args.caller.role }, decision.status);
  throw decision.status === 404
    ? new SimulationError('NOT_FOUND', 'NOT_FOUND')
    : new SimulationError('FORBIDDEN', 'FORBIDDEN');
}

/** The denial line: ids and the decision only (18.14). */
export function logDenial(
  log: Logger,
  args: {
    endpoint: Endpoint;
    routeKey: string;
    requestId: string;
    correlationId: string;
    role: Role | null;
  },
  status: number,
): void {
  log.warn('ACCESS_DENIED', {
    requestId: args.requestId,
    correlationId: args.correlationId,
    ...(args.role === null ? {} : { role: args.role }),
    permission: ENDPOINT_PERMISSIONS[args.endpoint].join(','),
    routeKey: args.routeKey,
    httpStatus: status,
  });
}

/**
 * Step 2 with its denial log: a missing, multiple or unknown role (or a missing `sub`) is
 * 403 and nothing has been read or written yet.
 */
export function authenticate(
  log: Logger,
  args: { endpoint: Endpoint; routeKey: string; requestId: string; correlationId: string },
  claims: Readonly<Record<string, unknown>> | undefined,
): Caller {
  const { sub, role } = readClaims(claims);
  if (sub === null || role === null) {
    logDenial(log, { ...args, role }, 403);
    throw new SimulationError('FORBIDDEN', 'FORBIDDEN');
  }
  return { sub, role };
}
