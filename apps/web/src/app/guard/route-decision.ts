// Route decisions and visible tabs (Requirements 17.11 to 17.15, 18.1, 18.2, 19.2, 20.10). Pure.
// Membership is presumed here (WS-3); ProjectContext confirms it with `projects.get`.
import { authorize, type Permission, type Role } from '@simtj/contracts';
import {
  PRIMARY_TABS,
  ROUTE_PERMISSION_TABLE,
  type ShellRouteId,
  type TabId,
} from './route-permissions';

export type RouteDecision = 'render' | 'notFound' | 'noRole';

function allowed(role: Role | null, permission: Permission): boolean {
  return authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed;
}

export function decideRoute(role: Role | null, permission: Permission): RouteDecision {
  if (role === null) return 'noRole';
  return allowed(role, permission) ? 'render' : 'notFound';
}

const TAB_PERMISSION: ReadonlyMap<TabId, Permission> = new Map(
  (Object.keys(ROUTE_PERMISSION_TABLE) as ShellRouteId[]).flatMap((id) => {
    const entry = ROUTE_PERMISSION_TABLE[id];
    return entry.tab === undefined ? [] : [[entry.tab, entry.permission] as const];
  }),
);

export function visibleTabs(role: Role | null): TabId[] {
  if (role === null) return [];
  return PRIMARY_TABS.filter((tab) => {
    const permission = TAB_PERMISSION.get(tab);
    return permission !== undefined && allowed(role, permission);
  });
}
