// The Route_Permission_Table equals the 17.10 mapping literally (task 11.3).
// Requirements: 17.10, 17.11, 17.12, 17.13, 17.15, 18.1, 18.2, 19.1, 19.2, 20.10
import { describe, expect, it } from 'vitest';
import { ADMIN_ROUTE, PRIMARY_TABS, ROUTE_PERMISSION_TABLE } from './route-permissions';

describe('Route_Permission_Table', () => {
  it('equals the 17.10 and A-24 mapping', () => {
    expect(ROUTE_PERMISSION_TABLE).toEqual({
      overview: { path: '/projects/:projectId', permission: 'project.view', tab: 'overview' },
      editor: { path: '/projects/:projectId/editor', permission: 'project.view', tab: 'plan' },
      playback: {
        path: '/projects/:projectId/playback',
        permission: 'run.replay',
        tab: 'simulate',
      },
      live: { path: '/projects/:projectId/runs/:runId/live', permission: 'run.replay' },
      runs: { path: '/projects/:projectId/runs', permission: 'project.view' },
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
    });
    expect(Object.keys(ROUTE_PERMISSION_TABLE)).not.toContain('scenarios');
  });

  it('lists the five primary tabs and the admin route', () => {
    expect(PRIMARY_TABS).toEqual(['overview', 'plan', 'simulate', 'compare', 'members']);
    expect(ADMIN_ROUTE).toEqual({ path: '/admin/users', permission: 'admin.users.manage' });
  });
});
