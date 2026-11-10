// decideConnection and readRole (Requirements 1.4, 1.13, 1.14, 12.8, 12.9; RT-4, RT-5, RT-19).
import { authorize, PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import type { TokenCheck } from './token.js';

export type ProjectState = 'active' | 'deleting' | 'missing';

export type ReasonCode =
  | 'TOKEN_INVALID'
  | 'TOKEN_EXPIRED'
  | 'ROLE_DENIED'
  | 'NOT_A_MEMBER'
  | 'RUN_NOT_FOUND'
  | 'AUTHORIZER_ERROR'
  | 'ALLOWED';

export interface DecisionInput {
  token: TokenCheck;
  /** `readRole(groups)` when the token is ok. */
  role: Role | null;
  run: { found: false } | { found: true; projectId: string };
  /** `null` when not read (an earlier deny). */
  project: ProjectState | null;
  /** `null` when not read (Admin, or an earlier deny). */
  isMember: boolean | null;
}

export type Decision =
  | { allowed: true; reason: 'ALLOWED'; role: Role; projectId: string }
  | { allowed: false; reason: Exclude<ReasonCode, 'ALLOWED'> };

const deny = (reason: Exclude<ReasonCode, 'ALLOWED'>): Decision => ({ allowed: false, reason });

/** RT-5: the claim must be an array of exactly one string, and that string must be a Role. */
export function readRole(groups: unknown): Role | null {
  if (!Array.isArray(groups) || groups.length !== 1) return null;
  const only: unknown = groups[0];
  return (ROLES as readonly unknown[]).includes(only) ? (only as Role) : null;
}

/** Whether the Role has the `run.viewLive` grant in the permission matrix. */
export function roleCanViewLive(role: Role | null): role is Role {
  return role !== null && PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW';
}

/** Pure. Precedence: token, role, run or project, membership, allow. */
export function decideConnection(i: DecisionInput): Decision {
  if (!i.token.ok) return deny(i.token.reason);
  if (!roleCanViewLive(i.role)) return deny('ROLE_DENIED');
  if (!i.run.found) return deny('RUN_NOT_FOUND');
  if (i.project === 'missing' || i.project === 'deleting') return deny('RUN_NOT_FOUND');
  // A required read that was not made cannot yield an allow.
  if (i.project === null) return deny('AUTHORIZER_ERROR');
  const isAdmin = i.role === 'simtj-admin';
  if (!isAdmin && i.isMember === null) return deny('AUTHORIZER_ERROR');
  if (!isAdmin && i.isMember === false) return deny('NOT_A_MEMBER');
  // Live_Permission_Check: the shared Authorizer must agree.
  const check = authorize({
    role: i.role,
    permission: 'run.viewLive',
    isProjectMember: isAdmin || i.isMember === true,
    isRunCreator: false,
  });
  if (!check.allowed) return deny('AUTHORIZER_ERROR');
  return { allowed: true, reason: 'ALLOWED', role: i.role, projectId: i.run.projectId };
}
