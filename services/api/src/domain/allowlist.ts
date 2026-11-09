// Allowlist administration (Requirement 25; design "Domain handlers > Allowlist").
// Each command is a pure planner over a `PoolSnapshot` plus an executor that runs
// the planned Cognito calls and builds the response from a fresh read. No email is
// ever written to a log line or to DynamoDB (25.20, 25.21).
import { createHash } from 'node:crypto';
import {
  FIELD_ERROR_MESSAGES,
  ROLES,
  USER_STATUSES,
  resolveRole,
  type AllowlistUser,
  type FieldError,
  type Role,
} from '@simtj/contracts';
import { decodeCursor, encodeCursor } from '../http/cursor.js';
import { DomainError } from '../http/errors.js';
import type { LimitBounds } from '../http/paging.js';
import type { HandlerResult } from '../http/pipeline.js';
import type { Logger } from '../ports/logger.js';
import type { CognitoPort } from '../ports/services.js';
import type { CognitoUser } from '../ports/types.js';

/** `GET /admin/users`: 1 to 60, default 50 (25.3). */
export const ALLOWLIST_LIST_LIMITS: LimitBounds = Object.freeze({ default: 50, max: 60 });

export type AllowlistAction = 'CREATE' | 'CHANGE_ROLE' | 'DISABLE' | 'ENABLE';

const ADMIN: Role = 'simtj-admin';
const EPOCH = '1970-01-01T00:00:00.000Z';
const ALLOWLIST_PARTITION = 'ALLOWLIST';

export interface PoolUser {
  readonly username: string;
  readonly userSub: string;
  readonly email: string;
  readonly enabled: boolean;
  readonly userStatus: string;
  readonly createdAt: string;
  readonly groups: readonly string[];
}

/** What a planner may read. A partial pool is only valid for planners that never count Admins. */
export interface PoolSnapshot {
  readonly users: readonly PoolUser[];
}

export type CognitoCall =
  | { readonly op: 'create'; readonly email: string }
  /** `target` is a username, or `CREATED` for the user made by the `create` call before it. */
  | { readonly op: 'addToGroup'; readonly target: string; readonly group: Role }
  | { readonly op: 'removeFromGroup'; readonly target: string; readonly group: Role }
  | { readonly op: 'disable'; readonly target: string }
  | { readonly op: 'enable'; readonly target: string }
  | { readonly op: 'signOut'; readonly target: string };

export type PoolScope =
  | { readonly kind: 'full' }
  | { readonly kind: 'email'; readonly email: string }
  | { readonly kind: 'sub'; readonly userSub: string };

export interface Plan {
  readonly calls: readonly CognitoCall[];
  /** What to re-read once the calls are done. */
  readonly reload: PoolScope;
  /** Throws a `DomainError` when the re-read state is not the intended one. */
  readonly respond: (after: PoolSnapshot) => HandlerResult;
}

const roleGroupsOf = (groups: readonly string[]): Role[] =>
  ROLES.filter((role) => groups.includes(role));

const isEnabledAdmin = (u: PoolUser): boolean => u.enabled && u.groups.includes(ADMIN);

/** Number of enabled users holding the Admin group (GP-10). Needs a full snapshot. */
export function countEnabledAdmins(pool: PoolSnapshot): number {
  return pool.users.filter(isEnabledAdmin).length;
}

/** The 25.3 view: no other Cognito attribute leaves the service (25.19). */
export function toAllowlistUser(user: PoolUser): AllowlistUser {
  const role = resolveRole(user.groups);
  if (role === null) throw new DomainError('SERVICE_UNAVAILABLE');
  const status = (USER_STATUSES as readonly string[]).includes(user.userStatus)
    ? (user.userStatus as AllowlistUser['userStatus'])
    : 'UNKNOWN';
  return {
    userSub: user.userSub,
    email: user.email,
    role,
    enabled: user.enabled,
    userStatus: status,
    createdAt: user.createdAt,
  };
}

const findBySub = (pool: PoolSnapshot, userSub: string): PoolUser | undefined =>
  pool.users.find((u) => u.userSub === userSub);

function roleConflict(user: PoolUser, role: Role): DomainError {
  // The error envelope has no detail field (contracts gap): the current userSub and
  // role travel as the messages of two field errors.
  const fieldErrors: FieldError[] = [
    { path: '/userSub', code: 'ROLE_CONFLICT', message: user.userSub },
    { path: '/role', code: 'ROLE_CONFLICT', message: role },
  ];
  return new DomainError('ROLE_CONFLICT', fieldErrors);
}

/** 25.6 to 25.9. */
export function planCreate(pool: PoolSnapshot, email: string, role: Role): Plan | DomainError {
  const existing = pool.users.find((u) => u.email === email);
  const reload: PoolScope = { kind: 'email', email };
  const respondWith =
    (status: number) =>
    (after: PoolSnapshot): HandlerResult => {
      const user = after.users.find((u) => u.email === email);
      if (user === undefined) throw new DomainError('SERVICE_UNAVAILABLE');
      return { status, body: toAllowlistUser(user) };
    };
  if (existing === undefined) {
    return {
      calls: [
        { op: 'create', email },
        { op: 'addToGroup', target: 'CREATED', group: role },
      ],
      reload,
      respond: respondWith(201),
    };
  }
  const current = resolveRole(existing.groups);
  if (current === null) {
    // The half-failed create of 25.9: the retry adds the missing membership.
    return {
      calls: [{ op: 'addToGroup', target: existing.username, group: role }],
      reload,
      respond: respondWith(201),
    };
  }
  if (current === role) return { calls: [], reload, respond: respondWith(200) };
  return roleConflict(existing, current);
}

/** 25.10 to 25.12, 25.16. `pool` must be full when the target is an enabled Admin. */
export function planChangeRole(
  pool: PoolSnapshot,
  userSub: string,
  role: Role,
): Plan | DomainError {
  const user = findBySub(pool, userSub);
  if (user === undefined) return new DomainError('NOT_FOUND');
  const reload: PoolScope = { kind: 'sub', userSub };
  const held = roleGroupsOf(user.groups);
  const verify = (after: PoolSnapshot): HandlerResult => {
    const now = findBySub(after, userSub);
    if (now === undefined) throw new DomainError('NOT_FOUND');
    const roles = roleGroupsOf(now.groups);
    if (roles.length !== 1 || roles[0] !== role) throw new DomainError('SERVICE_UNAVAILABLE');
    return { status: 200, body: toAllowlistUser(now) };
  };
  if (held.length === 1 && held[0] === role) return { calls: [], reload, respond: verify };
  if (isEnabledAdmin(user) && role !== ADMIN && countEnabledAdmins(pool) <= 1) {
    return new DomainError('LAST_ADMIN');
  }
  const calls: CognitoCall[] = [];
  if (!held.includes(role)) calls.push({ op: 'addToGroup', target: user.username, group: role });
  for (const group of held) {
    if (group !== role) calls.push({ op: 'removeFromGroup', target: user.username, group });
  }
  return { calls, reload, respond: verify };
}

/** 25.13, 25.15, 25.16. `AdminUserGlobalSignOut` runs even when already disabled. */
export function planDisable(pool: PoolSnapshot, userSub: string): Plan | DomainError {
  const user = findBySub(pool, userSub);
  if (user === undefined) return new DomainError('NOT_FOUND');
  if (isEnabledAdmin(user) && countEnabledAdmins(pool) <= 1) return new DomainError('LAST_ADMIN');
  const calls: CognitoCall[] = [];
  if (user.enabled) calls.push({ op: 'disable', target: user.username });
  calls.push({ op: 'signOut', target: user.username });
  return {
    calls,
    reload: { kind: 'sub', userSub },
    respond: (after) => {
      const now = findBySub(after, userSub);
      if (now === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, body: toAllowlistUser(now) };
    },
  };
}

/** 25.14, 25.15. */
export function planEnable(pool: PoolSnapshot, userSub: string): Plan | DomainError {
  const user = findBySub(pool, userSub);
  if (user === undefined) return new DomainError('NOT_FOUND');
  return {
    calls: user.enabled ? [] : [{ op: 'enable', target: user.username }],
    reload: { kind: 'sub', userSub },
    respond: (after) => {
      const now = findBySub(after, userSub);
      if (now === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, body: toAllowlistUser(now) };
    },
  };
}

// ---------------------------------------------------------------- Cognito I/O

function isNamed(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

/** A throttle is 429 (25.22); a missing user is 404 (25.18); anything else propagates. */
async function guardRead<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (isNamed(error, 'TooManyRequestsException')) throw new DomainError('RATE_LIMITED');
    throw error;
  }
}

function toPoolUser(user: CognitoUser, groups: readonly string[]): PoolUser {
  return {
    username: user.username,
    userSub: user.userSub,
    email: user.email,
    enabled: user.enabled,
    userStatus: user.userStatus,
    createdAt: user.createdAt ?? EPOCH,
    groups,
  };
}

async function withGroups(cognito: CognitoPort, user: CognitoUser): Promise<PoolUser | null> {
  try {
    return toPoolUser(user, await guardRead(() => cognito.adminListGroupsForUser(user.username)));
  } catch (error) {
    if (isNamed(error, 'UserNotFoundException')) return null;
    throw error;
  }
}

/** `ListUsers` pages plus `AdminListGroupsForUser` per user (GP-10). */
export async function loadPoolSnapshot(
  cognito: CognitoPort,
  scope: PoolScope,
): Promise<PoolSnapshot> {
  const found: CognitoUser[] = [];
  if (scope.kind === 'sub') {
    const user = await guardRead(() => cognito.adminGetUser(scope.userSub));
    if (user !== null) found.push(user);
  } else if (scope.kind === 'email') {
    found.push(...(await guardRead(() => cognito.listUsers({ email: scope.email }))).users);
  } else {
    let token: string | undefined;
    do {
      const page = await guardRead(() => cognito.listUsers(undefined, token));
      found.push(...page.users);
      token = page.nextToken;
    } while (token !== undefined);
  }
  const users: PoolUser[] = [];
  for (const user of found) {
    const loaded = await withGroups(cognito, user);
    if (loaded !== null) users.push(loaded);
  }
  return { users };
}

/** Runs the planned calls in order, then re-reads and builds the response. */
export async function executePlan(cognito: CognitoPort, plan: Plan): Promise<HandlerResult> {
  let created: CognitoUser | undefined;
  try {
    for (const call of plan.calls) {
      switch (call.op) {
        case 'create':
          created = await cognito.adminCreateUser(call.email);
          break;
        case 'addToGroup':
          await cognito.adminAddUserToGroup(resolveTarget(call.target, created), call.group);
          break;
        case 'removeFromGroup':
          await cognito.adminRemoveUserFromGroup(call.target, call.group);
          break;
        case 'disable':
          await cognito.adminDisableUser(call.target);
          break;
        case 'enable':
          await cognito.adminEnableUser(call.target);
          break;
        case 'signOut':
          await cognito.adminUserGlobalSignOut(call.target);
          break;
      }
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if (isNamed(error, 'TooManyRequestsException')) throw new DomainError('RATE_LIMITED');
    if (isNamed(error, 'UserNotFoundException')) throw new DomainError('NOT_FOUND');
    // 25.9, 25.11: a half-done command answers 503 and the retry converges.
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  // A just-created user may not be listed yet, so read it by sub (eventual consistency).
  const reload: PoolScope =
    created === undefined ? plan.reload : { kind: 'sub', userSub: created.userSub };
  const after = await loadPoolSnapshot(cognito, reload);
  return plan.respond(after);
}

function resolveTarget(target: string, created: CognitoUser | undefined): string {
  if (target !== 'CREATED') return target;
  if (created === undefined) throw new TypeError('addToGroup before create');
  return created.username;
}

// ------------------------------------------------------------------ commands

export interface AllowlistListInput {
  readonly sub: string;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** `GET /admin/users`: one Cognito page per request, sliced by `limit` (25.3). */
export async function listAllowlistUsers(
  cognito: CognitoPort,
  input: AllowlistListInput,
): Promise<{ items: AllowlistUser[]; nextCursor: string | null }> {
  const scope = { sub: input.sub, partition: ALLOWLIST_PARTITION };
  let startToken = '';
  let skip = 0;
  if (input.cursor !== undefined) {
    const key = decodeCursor(input.cursor, {
      ...scope,
      lastKeyPatterns: { token: /^[\x21-\x7e]{0,1200}$/, skip: /^[0-9]{1,3}$/ },
    });
    startToken = key['token'] ?? '';
    skip = Number.parseInt(key['skip'] ?? '0', 10);
  }
  const page = await guardRead(() =>
    cognito.listUsers(undefined, startToken === '' ? undefined : startToken),
  );
  const slice = page.users.slice(skip, skip + input.limit);
  const items: AllowlistUser[] = [];
  for (const user of slice) {
    const loaded = await withGroups(cognito, user);
    // A user in no Role_Group (a half-failed create, 25.9) has no role to show.
    if (loaded !== null && resolveRole(loaded.groups) !== null) items.push(toAllowlistUser(loaded));
  }
  let lastKey: Record<string, string> | null = null;
  if (skip + input.limit < page.users.length) {
    lastKey = { token: startToken, skip: String(skip + input.limit) };
  } else if (page.nextToken !== undefined) {
    lastKey = { token: page.nextToken, skip: '0' };
  }
  return { items, nextCursor: lastKey === null ? null : encodeCursor({ ...scope, lastKey }) };
}

/** Rejects an email that is not valid once lowercased, before any Cognito call (25.4). */
export function normalizeEmail(email: string): string {
  const normalized = email.toLowerCase();
  if (normalized.includes('"') || normalized.includes('\\')) {
    throw new DomainError('VALIDATION_ERROR', [
      { path: '/email', code: 'INVALID_FORMAT', message: FIELD_ERROR_MESSAGES.INVALID_FORMAT },
    ]);
  }
  return normalized;
}

function unwrap(plan: Plan | DomainError): Plan {
  if (plan instanceof DomainError) throw plan;
  return plan;
}

export async function createAllowlistUser(
  cognito: CognitoPort,
  input: { readonly email: string; readonly role: Role },
): Promise<{ result: HandlerResult; targetSub?: string | undefined }> {
  const pool = await loadPoolSnapshot(cognito, { kind: 'email', email: input.email });
  const result = await executePlan(cognito, unwrap(planCreate(pool, input.email, input.role)));
  return { result, targetSub: subOf(result) };
}

async function loadForAdminChange(cognito: CognitoPort, userSub: string): Promise<PoolSnapshot> {
  const target = await loadPoolSnapshot(cognito, { kind: 'sub', userSub });
  const user = target.users[0];
  // Only an enabled Admin can be the last Admin, so only then count the whole pool (GP-10).
  return user !== undefined && isEnabledAdmin(user)
    ? loadPoolSnapshot(cognito, { kind: 'full' })
    : target;
}

export async function changeAllowlistRole(
  cognito: CognitoPort,
  userSub: string,
  role: Role,
): Promise<HandlerResult> {
  const pool = await loadForAdminChange(cognito, userSub);
  return executePlan(cognito, unwrap(planChangeRole(pool, userSub, role)));
}

export async function disableAllowlistUser(
  cognito: CognitoPort,
  userSub: string,
): Promise<HandlerResult> {
  const pool = await loadForAdminChange(cognito, userSub);
  return executePlan(cognito, unwrap(planDisable(pool, userSub)));
}

export async function enableAllowlistUser(
  cognito: CognitoPort,
  userSub: string,
): Promise<HandlerResult> {
  const pool = await loadPoolSnapshot(cognito, { kind: 'sub', userSub });
  return executePlan(cognito, unwrap(planEnable(pool, userSub)));
}

function subOf(result: HandlerResult): string | undefined {
  const body = result.body as { userSub?: unknown } | undefined;
  return typeof body?.userSub === 'string' ? body.userSub : undefined;
}

// --------------------------------------------------------------------- audit

/** Hex SHA-256 of a `sub` (25.20). */
export function hashSub(sub: string): string {
  return createHash('sha256').update(sub).digest('hex');
}

/** One Audit_Log_Entry: hashed subs, no email (25.20). */
export function writeAudit(
  logger: Logger,
  entry: {
    readonly actorSub: string;
    readonly targetSub?: string | undefined;
    readonly action: AllowlistAction;
    readonly role?: Role | undefined;
    readonly outcome: string;
    readonly correlationId: string;
    readonly requestId: string;
  },
): void {
  logger.log('info', 'audit.action', {
    requestId: entry.requestId,
    correlationId: entry.correlationId,
    actorSubHash: hashSub(entry.actorSub),
    ...(entry.targetSub === undefined ? {} : { targetSubHash: hashSub(entry.targetSub) }),
    action: entry.action,
    ...(entry.role === undefined ? {} : { role: entry.role }),
    outcome: entry.outcome,
  });
}
