// Path builders for every link the shell draws. One place, so `paths.test.ts` can check each result
// against the route table in `routes.tsx`.
//
// Home is the project list (`/projects`), not a project's Overview: Overview needs a project id, the
// list does not, and every signed-in role (and the no-role page) can reach it. `/` redirects to it.
import { ADMIN_ROUTE, ROUTE_PERMISSION_TABLE, type TabId } from './guard/route-permissions';
export const HOME_PATH = '/projects';
/** The About page. Public, so the sign-in screen can link to it. */
export const ABOUT_PATH = '/about';
const TAB_ROUTE = {
  overview: 'overview',
  plan: 'editor',
  simulate: 'playback',
  compare: 'comparison',
  members: 'members',
} as const satisfies Record<TabId, keyof typeof ROUTE_PERMISSION_TABLE>;
export function tabPath(tab: TabId, projectId: string): string {
  return ROUTE_PERMISSION_TABLE[TAB_ROUTE[tab]].path.replace(
    ':projectId',
    encodeURIComponent(projectId),
  );
}
export function livePath(projectId: string, runId: string): string {
  return ROUTE_PERMISSION_TABLE.live.path
    .replace(':projectId', encodeURIComponent(projectId))
    .replace(':runId', encodeURIComponent(runId));
}
export function runsPath(projectId: string): string {
  return ROUTE_PERMISSION_TABLE.runs.path.replace(':projectId', encodeURIComponent(projectId));
}

export function projectPath(projectId: string): string {
  return tabPath('overview', projectId);
}
export const ADMIN_USERS_PATH = ADMIN_ROUTE.path;
