// Route_Permission_Table (Requirements 17.10, 17.11, 18.1, 19.1; A-23, A-24). No `scenarios` entry.
import type { Permission } from '@simtj/contracts';

export type TabId = 'overview' | 'plan' | 'simulate' | 'compare' | 'members';

export type ShellRouteId = 'overview' | 'editor' | 'playback' | 'live' | 'comparison' | 'members';

export interface RoutePermission {
  path: string;
  permission: Permission;
  tab?: TabId;
}

export const ROUTE_PERMISSION_TABLE: Readonly<Record<ShellRouteId, RoutePermission>> = {
  overview: { path: '/projects/:projectId', permission: 'project.view', tab: 'overview' },
  editor: { path: '/projects/:projectId/editor', permission: 'project.view', tab: 'plan' },
  playback: { path: '/projects/:projectId/playback', permission: 'run.replay', tab: 'simulate' },
  live: { path: '/projects/:projectId/runs/:runId/live', permission: 'run.replay' },
  comparison: {
    path: '/projects/:projectId/comparison',
    permission: 'comparison.view',
    tab: 'compare',
  },
  members: {
    path: '/projects/:projectId/members',
    permission: 'project.members.manage',
    tab: 'members',
  },
};

export const PRIMARY_TABS: readonly TabId[] = [
  'overview',
  'plan',
  'simulate',
  'compare',
  'members',
];

export const ADMIN_ROUTE = { path: '/admin/users', permission: 'admin.users.manage' } as const;
