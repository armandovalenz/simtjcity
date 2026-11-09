// Project membership (Requirement 22; design "Domain handlers > Membership").
// The membership item holds ids and times only: no email, display name or Role
// (22.11). Cognito is read to decide who may be added and to build member views.
import {
  CURRENT_SCHEMA_VERSION,
  FIELD_ERROR_MESSAGES,
  resolveRole,
  type FieldError,
  type ProjectMemberView,
  type ProjectMembership,
} from '@simtj/contracts';
import { decodeCursor } from '../http/cursor.js';
import { DomainError } from '../http/errors.js';
import { asStartKey, nextCursorOf } from '../http/paging.js';
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Clock, CognitoPort } from '../ports/services.js';
import type { CognitoUser } from '../ports/types.js';
import {
  fromItem,
  membershipKey,
  membershipToItem,
  projectKey,
  projectPk,
} from '../store/items.js';
import { listProjectMemberships } from '../store/queries.js';
import { buildMemberViews } from './member-view.js';

/**
 * The `fieldErrors[].code` for an email that matches more than one Cognito user
 * (22.8). The requirement names `AMBIGUOUS_EMAIL`, which `@simtj/contracts` does
 * not yet register in `FIELD_ERROR_CODES`; until a contracts PR adds it, the
 * closest registered code, `DUPLICATE`, keeps the envelope contract-valid.
 */
export const AMBIGUOUS_EMAIL_FIELD_CODE: FieldError['code'] = 'DUPLICATE';

/** One message for all three reasons a user cannot be added (22.7). */
const NOT_ALLOWLISTED = (): DomainError => new DomainError('USER_NOT_ALLOWLISTED');

const MEMBER_PK_PREFIX = 'PROJECT#';
const MEMBER_SK_PATTERN = /^MEMBER#[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface MembershipDeps {
  readonly db: Db;
  readonly cognito: CognitoPort;
  readonly clock: Clock;
}

export interface MemberWrite {
  readonly membership: ProjectMembership;
  /** `true`: a new item (HTTP 201). `false`: the stored item, unchanged (HTTP 200). */
  readonly created: boolean;
}

function fieldError(path: string, code: FieldError['code']): DomainError {
  const message =
    (FIELD_ERROR_MESSAGES as Readonly<Record<string, string>>)[code] ??
    'The request failed validation.';
  return new DomainError('VALIDATION_ERROR', [{ path, code, message }]);
}

/** A Cognito throttle becomes 429 RATE_LIMITED; anything else propagates (22.15). */
async function guardCognito<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof Error && error.name === 'TooManyRequestsException') {
      throw new DomainError('RATE_LIMITED');
    }
    throw error;
  }
}

/**
 * Resolves the member to add with exactly one `ListUsers` call (22.2). An email
 * with `"` or `\` is rejected before any Cognito call (22.3). Zero users, a
 * disabled user, or a user in no Role_Group give the same `USER_NOT_ALLOWLISTED`
 * (22.7); more than one user for an email gives `AMBIGUOUS_EMAIL` (22.8).
 */
export async function resolveMemberTarget(
  cognito: CognitoPort,
  target: { readonly userSub: string } | { readonly email: string },
): Promise<string> {
  let users: readonly CognitoUser[];
  if ('email' in target) {
    const email = target.email.toLowerCase();
    if (email.includes('"') || email.includes('\\')) throw fieldError('/email', 'INVALID_FORMAT');
    users = (await guardCognito(() => cognito.listUsers({ email }))).users;
    if (users.length > 1) throw fieldError('/email', AMBIGUOUS_EMAIL_FIELD_CODE);
  } else {
    users = (await guardCognito(() => cognito.listUsers({ sub: target.userSub }))).users;
    users = users.filter((u) => u.userSub === target.userSub);
  }
  const user = users[0];
  if (user === undefined || !user.enabled) throw NOT_ALLOWLISTED();
  let groups: string[];
  try {
    groups = await guardCognito(() => cognito.adminListGroupsForUser(user.username));
  } catch (error) {
    if (error instanceof Error && error.name === 'UserNotFoundException') throw NOT_ALLOWLISTED();
    throw error;
  }
  if (resolveRole(groups) === null) throw NOT_ALLOWLISTED();
  return user.userSub;
}

/**
 * `PUT` and `POST` share this write (22.4, 22.5, 22.6). `PutItem` under
 * `attribute_not_exists(SK)`; when the item exists the stored one is returned
 * unchanged. The loop covers a delete that lands between the failed put and the
 * read.
 */
export async function addMember(
  deps: MembershipDeps,
  input: {
    readonly projectId: string;
    readonly addedBy: string;
    readonly target: { readonly userSub: string } | { readonly email: string };
  },
): Promise<MemberWrite> {
  const projectItem = await deps.db.get(projectKey(input.projectId), { consistent: true });
  if (projectItem === null || projectItem['deleting'] === true) {
    throw new DomainError('NOT_FOUND');
  }
  const projectCreatedAt = fromItem('Project', projectItem).createdAt;
  const userSub = await resolveMemberTarget(deps.cognito, input.target);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const membership: ProjectMembership = {
      schemaVersion: CURRENT_SCHEMA_VERSION.ProjectMembership,
      projectId: input.projectId,
      userSub,
      addedBy: input.addedBy,
      addedAt: deps.clock.now().toISOString(),
    };
    try {
      await deps.db.put(membershipToItem(membership, projectCreatedAt), {
        kind: 'attributeNotExists',
        attribute: 'SK',
      });
      return { membership, created: true };
    } catch (error) {
      if (!(error instanceof ConditionFailed)) throw error;
    }
    const stored = await deps.db.get(membershipKey(input.projectId, userSub), {
      consistent: true,
    });
    if (stored !== null) {
      return { membership: fromItem('ProjectMembership', stored), created: false };
    }
  }
  throw new DomainError('SERVICE_UNAVAILABLE');
}

export async function getMember(
  db: Db,
  projectId: string,
  userSub: string,
): Promise<ProjectMembership> {
  const item = await db.get(membershipKey(projectId, userSub), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('ProjectMembership', item);
}

/** 204 whether or not the item existed (22.9). */
export async function deleteMember(db: Db, projectId: string, userSub: string): Promise<void> {
  await db.delete(membershipKey(projectId, userSub));
}

export interface MemberPage {
  readonly items: ProjectMemberView[];
  readonly nextCursor: string | null;
}

/**
 * `begins_with(SK, MEMBER#)` in the project partition (17.5), then one view per
 * item. A throttled Cognito call returns 429 and no partial page (22.15).
 */
export async function listMembers(
  deps: MembershipDeps & { readonly onInvalidAttribute?: () => void },
  input: {
    readonly projectId: string;
    readonly sub: string;
    readonly limit: number;
    readonly cursor?: string | undefined;
  },
): Promise<MemberPage> {
  const partition = projectPk(input.projectId);
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^${MEMBER_PK_PREFIX}${input.projectId}$`),
              SK: MEMBER_SK_PATTERN,
            },
          }),
        );
  const page = await listProjectMemberships(deps.db, input.projectId, {
    limit: input.limit,
    forward: true,
    ...(startKey === undefined ? {} : { startKey }),
  });
  const views = await buildMemberViews(page.items, deps.cognito, {
    ...(deps.onInvalidAttribute === undefined
      ? {}
      : { onInvalidAttribute: deps.onInvalidAttribute }),
  });
  if (views === 'RATE_LIMITED') throw new DomainError('RATE_LIMITED');
  return { items: views, nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }) };
}
