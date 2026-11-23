// Every path the shell's link helpers build must match a declared route, and never the catch-all.
import { matchRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ROUTE_PERMISSION_TABLE, PRIMARY_TABS } from './guard/route-permissions';
import {
  ABOUT_PATH,
  ADMIN_USERS_PATH,
  HOME_PATH,
  livePath,
  projectPath,
  runsPath,
  tabPath,
} from './paths';
import { createAppRoutes } from './routes';
const routes = createAppRoutes({ fallbackMode: 'off', onSignOut: () => undefined });
function declared(path: string): boolean {
  const matches = matchRoutes(routes, path);
  const last = matches?.at(-1)?.route.path;
  return last !== undefined && last !== '*';
}
describe('shell link helpers match declared routes', () => {
  it('home, admin users and project overview', () => {
    expect(declared(HOME_PATH)).toBe(true);
    expect(declared(ADMIN_USERS_PATH)).toBe(true);
    expect(declared(projectPath('prj-1'))).toBe(true);
  });
  it('about page', () => {
    expect(declared(ABOUT_PATH)).toBe(true);
  });
  it.each(PRIMARY_TABS)('tab %s', (tab) => {
    expect(declared(tabPath(tab, 'prj-1'))).toBe(true);
  });
  it('live run', () => {
    expect(declared(livePath('prj-1', 'run-1'))).toBe(true);
  });
  it('runs list', () => {
    expect(declared(runsPath('prj-1'))).toBe(true);
    expect(runsPath('a b')).toBe('/projects/a%20b/runs');
  });
  it('every entry of the route permission table resolves with sample params', () => {
    for (const entry of Object.values(ROUTE_PERMISSION_TABLE)) {
      const path = entry.path.replace(':projectId', 'prj-1').replace(':runId', 'run-1');
      expect(declared(path), path).toBe(true);
    }
  });
  it('encodes ids and still matches', () => {
    expect(declared(tabPath('plan', 'a b/c'.replace('/', '')))).toBe(true);
    expect(tabPath('plan', 'a b')).toBe('/projects/a%20b/editor');
  });
  it('rejects an undeclared path (guards the helper itself)', () => {
    expect(declared('/projects/prj-1/nope')).toBe(false);
  });
});
