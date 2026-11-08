// Member views (Requirement 22.10, 22.13 to 22.16; design "Membership"). A view
// joins a stored Project_Membership with the member's Cognito attributes read at
// request time. Email, display name and Role are never stored (22.11).
import {
  DisplayNameSchema,
  EmailSchema,
  resolveRole,
  type ProjectMemberView,
  type ProjectMembership,
} from '@simtj/contracts';
import type { CognitoPort } from '../ports/services.js';

/** Calls in flight at once while building a page (GP-18). */
export const MEMBER_VIEW_CONCURRENCY = 5;

export interface CognitoMemberFacts {
  readonly found: boolean;
  readonly email?: string | undefined;
  readonly name?: string | undefined;
  readonly groups: readonly string[];
}

/** An attribute that is present but fails its Contract rule (for example a name that is too long). */
export function hasInvalidAttribute(facts: CognitoMemberFacts): boolean {
  if (!facts.found) return false;
  const emailBad =
    facts.email !== undefined && facts.email !== '' && !EmailSchema.safeParse(facts.email).success;
  const nameBad =
    facts.name !== undefined &&
    facts.name !== '' &&
    !DisplayNameSchema.safeParse(facts.name).success;
  return emailBad || nameBad;
}

/**
 * `email` from the Cognito `email`, `displayName` from `name`, `role` from the
 * Role_Resolver, each `null` when Cognito has no user or no usable value
 * (22.13, 22.14). A value that cannot pass the `ProjectMemberView` Contract
 * becomes `null` too, so one malformed attribute never fails the page.
 */
export function toMemberView(
  membership: ProjectMembership,
  facts: CognitoMemberFacts,
): ProjectMemberView {
  const email =
    facts.found && facts.email !== undefined && EmailSchema.safeParse(facts.email).success
      ? facts.email
      : null;
  const displayName =
    facts.found && facts.name !== undefined && DisplayNameSchema.safeParse(facts.name).success
      ? facts.name
      : null;
  return {
    userSub: membership.userSub,
    email,
    displayName,
    role: facts.found ? resolveRole(facts.groups) : null,
    addedBy: membership.addedBy,
    addedAt: membership.addedAt,
  };
}

export interface BuildMemberViewsOptions {
  /** One lookup per `userSub` for the lifetime of the memo (request-scoped). */
  readonly memo?: Map<string, Promise<CognitoMemberFacts>>;
  /** Called once per member whose email or name was dropped; carries no value. */
  readonly onInvalidAttribute?: () => void;
}

function isThrottle(error: unknown): boolean {
  return error instanceof Error && error.name === 'TooManyRequestsException';
}

function isUserNotFound(error: unknown): boolean {
  return error instanceof Error && error.name === 'UserNotFoundException';
}

async function readFacts(cognito: CognitoPort, userSub: string): Promise<CognitoMemberFacts> {
  const user = await cognito.adminGetUser(userSub);
  if (user === null) return { found: false, groups: [] };
  try {
    const groups = await cognito.adminListGroupsForUser(userSub);
    return {
      found: true,
      email: user.email === '' ? undefined : user.email,
      name: user.name === undefined || user.name === '' ? undefined : user.name,
      groups,
    };
  } catch (error) {
    if (isUserNotFound(error)) return { found: false, groups: [] };
    throw error;
  }
}

/**
 * One view per membership, in the order of `items`. Cognito is read with
 * `AdminGetUser` and `AdminListGroupsForUser` for each `userSub` (GP-18), at
 * most `MEMBER_VIEW_CONCURRENCY` members at once. A missing user gives three
 * `null` fields. A throttle aborts the page with `'RATE_LIMITED'` and no views
 * (22.15); any other failure is thrown.
 */
export async function buildMemberViews(
  items: readonly ProjectMembership[],
  cognito: CognitoPort,
  options: BuildMemberViewsOptions = {},
): Promise<ProjectMemberView[] | 'RATE_LIMITED'> {
  const memo = options.memo ?? new Map<string, Promise<CognitoMemberFacts>>();
  const views: (ProjectMemberView | undefined)[] = new Array<ProjectMemberView | undefined>(
    items.length,
  );
  let next = 0;
  const state: { throttled: boolean; failure?: { error: unknown } } = { throttled: false };

  const worker = async (): Promise<void> => {
    while (!state.throttled && state.failure === undefined) {
      const index = next;
      next += 1;
      const membership = items[index];
      if (membership === undefined) return;
      let lookup = memo.get(membership.userSub);
      if (lookup === undefined) {
        lookup = readFacts(cognito, membership.userSub);
        memo.set(membership.userSub, lookup);
      }
      try {
        const facts = await lookup;
        if (hasInvalidAttribute(facts)) options.onInvalidAttribute?.();
        views[index] = toMemberView(membership, facts);
      } catch (error) {
        if (isThrottle(error)) state.throttled = true;
        else state.failure ??= { error };
      }
    }
  };

  const workers = Array.from({ length: Math.min(MEMBER_VIEW_CONCURRENCY, items.length) }, worker);
  await Promise.all(workers);
  if (state.failure !== undefined) throw state.failure.error;
  if (state.throttled) return 'RATE_LIMITED';
  return views.filter((v): v is ProjectMemberView => v !== undefined);
}
