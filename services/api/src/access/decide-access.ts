// Access decision (Requirements 6.4, 6.5, 6.7, 6.8, 6.16; design "Access (6.4 to
// 6.9)"). Pure: the 404 comes before the 403, and Admin skips membership.
import { AUTHZ_REASON_ERROR_CODE, authorize, type Permission, type Role } from '@simtj/contracts';

export type AccessDecision =
  { readonly kind: 'ALLOW' } | { readonly kind: 'DENY'; readonly code: 'NOT_FOUND' | 'FORBIDDEN' };

export interface AccessInput {
  readonly role: Role;
  readonly permission: Permission;
  readonly projectExists: boolean;
  readonly isMember: boolean;
}

/**
 * 1. A project that does not exist gives `NOT_FOUND`.
 * 2. `authorize` checks membership (Admin skips it) before the grant, so a
 *    non-member gets `NOT_FOUND` and a member without the grant gets `FORBIDDEN`.
 * `isRunCreator` is `false` here: run-creator rules belong to the run routes.
 */
export function decideAccess(i: AccessInput): AccessDecision {
  if (!i.projectExists) return { kind: 'DENY', code: 'NOT_FOUND' };
  const result = authorize({
    role: i.role,
    permission: i.permission,
    isProjectMember: i.isMember,
    isRunCreator: false,
  });
  if (result.allowed) return { kind: 'ALLOW' };
  return { kind: 'DENY', code: AUTHZ_REASON_ERROR_CODE[result.reason] };
}
