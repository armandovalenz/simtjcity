// Permission_Check (Requirements 17.5, 17.6, 17.8, 17.17). A UI hint only: the server enforces.
// Roles, permissions and the grant table live in `@simtj/contracts`; none is declared here.
import { authorize, type Permission } from '@simtj/contracts';
import { useSyncExternalStore } from 'react';
import { getSessionReader, getSessionSnapshot } from './active-session';
import type { SessionClaims, SessionSnapshot } from './session-store';

export interface PermissionContext {
  isRunCreator?: boolean;
}

/** Pure. A `null` role is always denied (`authorize` returns `ROLE_DENIED`, 17.6). */
export function checkPermission(
  snapshot: Pick<SessionSnapshot, 'role' | 'activeProjectId' | 'visibleProjectIds'>,
  permission: Permission,
  ctx?: PermissionContext,
): boolean {
  const isProjectMember =
    snapshot.activeProjectId !== null && snapshot.visibleProjectIds.has(snapshot.activeProjectId);
  return authorize({
    role: snapshot.role,
    permission,
    isProjectMember,
    isRunCreator: ctx?.isRunCreator ?? false,
  }).allowed;
}

/** Against the current snapshot, without subscribing. */
export function can(permission: Permission, ctx?: PermissionContext): boolean {
  return checkPermission(getSessionSnapshot(), permission, ctx);
}

function useSnapshot(): SessionSnapshot {
  const reader = getSessionReader();
  return useSyncExternalStore(reader.subscribe, reader.getSnapshot, reader.getSnapshot);
}

/** Re-renders when the writer publishes a new role, project or Visible_Project set (17.17). */
export function useCan(permission: Permission, ctx?: PermissionContext): boolean {
  return checkPermission(useSnapshot(), permission, ctx);
}

export function useCurrentRole(): SessionSnapshot['role'] {
  return useSnapshot().role;
}

export function useSessionClaims(): SessionClaims | null {
  return useSnapshot().claims;
}
