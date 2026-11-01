// The Authorizer (Requirement 23.10–23.16, 23.19; design "Access control"). A
// pure function in both languages: no I/O, clock or environment access (23.16),
// so every enforcement point grants and denies exactly the same actions.

import { PERMISSION_MATRIX, type Permission } from './permissions.js';
import { type Role } from './roles.js';

/** Why the Authorizer denied (23.10). */
export type AuthzReason = 'ROLE_DENIED' | 'NOT_A_MEMBER' | 'NOT_RUN_CREATOR';

/** `{ allowed, reason }` of one authorization decision (23.10). */
export type AuthzResult =
  | { readonly allowed: true; readonly reason: null }
  | { readonly allowed: false; readonly reason: AuthzReason };

/**
 * Maps each deny reason to the `ErrorEnvelope` code an enforcement point returns
 * (23.19): a role denial inside a visible project is `FORBIDDEN`, and a
 * non-member gets `NOT_FOUND` so no hint leaks that the project exists.
 */
export const AUTHZ_REASON_ERROR_CODE: Readonly<Record<AuthzReason, 'FORBIDDEN' | 'NOT_FOUND'>> =
  Object.freeze({
    ROLE_DENIED: 'FORBIDDEN',
    NOT_RUN_CREATOR: 'FORBIDDEN',
    NOT_A_MEMBER: 'NOT_FOUND',
  });

export interface AuthzInput {
  readonly role: Role | null;
  readonly permission: Permission;
  readonly isProjectMember: boolean;
  readonly isRunCreator: boolean;
}

const ALLOWED: AuthzResult = Object.freeze({ allowed: true, reason: null });

function deny(reason: AuthzReason): AuthzResult {
  return { allowed: false, reason };
}

/**
 * Decides in this fixed order (design "Access control"):
 *   1. `role` null → `ROLE_DENIED` (23.15).
 *   2. non-admin and not a member → `NOT_A_MEMBER` (23.12).
 *   3. grant `DENY` → `ROLE_DENIED` (23.13).
 *   4. grant `ALLOW_IF_RUN_CREATOR` and not the creator → `NOT_RUN_CREATOR` (23.14).
 *   5. otherwise allowed.
 * Admin skips step 2 and decides from the matrix alone (23.11); membership is
 * checked before the grant, so a non-member always gets `NOT_FOUND` (23.19).
 */
export function authorize(i: AuthzInput): AuthzResult {
  if (i.role === null) return deny('ROLE_DENIED');
  if (i.role !== 'simtj-admin' && !i.isProjectMember) return deny('NOT_A_MEMBER');
  const grant = PERMISSION_MATRIX[i.role][i.permission];
  if (grant === 'DENY') return deny('ROLE_DENIED');
  if (grant === 'ALLOW_IF_RUN_CREATOR' && !i.isRunCreator) return deny('NOT_RUN_CREATOR');
  return ALLOWED;
}
