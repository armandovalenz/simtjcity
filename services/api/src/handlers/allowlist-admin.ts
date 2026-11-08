// Component `allowlist-admin` (design "Function map"): GET/POST /admin/users and
// PUT|POST /admin/users/{userSub}/{role|disable|enable}. Every route needs
// `admin.users.manage` with `isProjectMember` false (25.1, 25.2).
import {
  AllowlistUserSchema,
  UuidSchema,
  pageResponseSchema,
  type ChangeRoleRequest,
  type CreateAllowlistUserRequest,
  type Role,
} from '@simtj/contracts';
import {
  ALLOWLIST_LIST_LIMITS,
  changeAllowlistRole,
  createAllowlistUser,
  disableAllowlistUser,
  enableAllowlistUser,
  listAllowlistUsers,
  normalizeEmail,
  writeAudit,
  type AllowlistAction,
} from '../domain/allowlist.js';
import { createDispatcher } from '../http/dispatch.js';
import { DomainError } from '../http/errors.js';
import { resolveLimit } from '../http/paging.js';
import { route, type HandlerResult, type RequestContext } from '../http/pipeline.js';
import { createProjectComponentDeps } from '../runtime/deps.js';

const userPath = { userSub: UuidSchema };
const AllowlistPageSchema = pageResponseSchema(AllowlistUserSchema);

/** Runs a state-changing command and writes its one Audit_Log_Entry, success or failure (25.20). */
async function audited<B, Q, P>(
  ctx: RequestContext<B, Q, P>,
  action: AllowlistAction,
  role: Role | undefined,
  knownTarget: string | undefined,
  command: () => Promise<{ result: HandlerResult; targetSub?: string | undefined }>,
): Promise<HandlerResult> {
  const entry = {
    actorSub: ctx.caller.sub,
    action,
    role,
    correlationId: ctx.correlationId,
    requestId: ctx.requestId,
  };
  try {
    const { result, targetSub } = await command();
    writeAudit(ctx.deps.logger, {
      ...entry,
      targetSub: targetSub ?? knownTarget,
      outcome: 'SUCCEEDED',
    });
    return result;
  } catch (error) {
    writeAudit(ctx.deps.logger, {
      ...entry,
      targetSub: knownTarget,
      outcome: error instanceof DomainError ? error.code : 'INTERNAL_ERROR',
    });
    throw error;
  }
}

/** `GET /admin/users?limit&cursor` (25.3). */
export const listUsersRoute = route<undefined, { limit?: number; cursor?: string }>(
  {
    routeKey: 'GET /admin/users',
    permission: 'admin.users.manage',
    projectScoped: false,
    idempotent: false,
    query: 'PageQuery',
    path: {},
    response: { schema: AllowlistPageSchema },
  },
  async ({ query, caller, deps }) => ({
    status: 200,
    body: await listAllowlistUsers(deps.cognito, {
      sub: caller.sub,
      limit: resolveLimit(query.limit, ALLOWLIST_LIST_LIMITS),
      cursor: query.cursor,
    }),
  }),
);

/**
 * `POST /admin/users` (25.6 to 25.9). The pipeline lowercases the email before
 * the contract check (25.4), because the contract rejects uppercase, so an invalid
 * body is rejected before the idempotency gate (16.6).
 */
export const createUserRoute = route<CreateAllowlistUserRequest>(
  {
    routeKey: 'POST /admin/users',
    permission: 'admin.users.manage',
    projectScoped: false,
    idempotent: true,
    redactReplayBody: true,
    allowRoleField: true,
    body: 'CreateAllowlistUserRequest',
    normalizeBody: (raw) => {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
      const record = { ...(raw as Record<string, unknown>) };
      if (typeof record['email'] === 'string') record['email'] = normalizeEmail(record['email']);
      return record;
    },
    path: {},
    response: 'AllowlistUser',
  },
  async (ctx) => {
    const { email, role } = ctx.body;
    return audited(ctx, 'CREATE', role, undefined, () =>
      createAllowlistUser(ctx.deps.cognito, { email, role }),
    );
  },
);
/** `PUT /admin/users/{userSub}/role` (25.10 to 25.12, 25.16). */
export const changeRoleRoute = route<ChangeRoleRequest, undefined, { userSub: string }>(
  {
    routeKey: 'PUT /admin/users/{userSub}/role',
    permission: 'admin.users.manage',
    projectScoped: false,
    idempotent: false,
    allowRoleField: true,
    body: 'ChangeRoleRequest',
    path: userPath,
    response: 'AllowlistUser',
  },
  async (ctx) =>
    audited(ctx, 'CHANGE_ROLE', ctx.body.role, ctx.path.userSub, async () => ({
      result: await changeAllowlistRole(ctx.deps.cognito, ctx.path.userSub, ctx.body.role),
    })),
);

/** `POST /admin/users/{userSub}/disable` (25.13, 25.15, 25.16). */
export const disableUserRoute = route<undefined, undefined, { userSub: string }>(
  {
    routeKey: 'POST /admin/users/{userSub}/disable',
    permission: 'admin.users.manage',
    projectScoped: false,
    idempotent: true,
    redactReplayBody: true,
    path: userPath,
    response: 'AllowlistUser',
  },
  async (ctx) =>
    audited(ctx, 'DISABLE', undefined, ctx.path.userSub, async () => ({
      result: await disableAllowlistUser(ctx.deps.cognito, ctx.path.userSub),
    })),
);

/** `POST /admin/users/{userSub}/enable` (25.14, 25.15). */
export const enableUserRoute = route<undefined, undefined, { userSub: string }>(
  {
    routeKey: 'POST /admin/users/{userSub}/enable',
    permission: 'admin.users.manage',
    projectScoped: false,
    idempotent: true,
    redactReplayBody: true,
    path: userPath,
    response: 'AllowlistUser',
  },
  async (ctx) =>
    audited(ctx, 'ENABLE', undefined, ctx.path.userSub, async () => ({
      result: await enableAllowlistUser(ctx.deps.cognito, ctx.path.userSub),
    })),
);

export const handler = createDispatcher(
  {
    'GET /admin/users': listUsersRoute,
    'POST /admin/users': createUserRoute,
    'PUT /admin/users/{userSub}/role': changeRoleRoute,
    'POST /admin/users/{userSub}/disable': disableUserRoute,
    'POST /admin/users/{userSub}/enable': enableUserRoute,
  },
  createProjectComponentDeps,
);
