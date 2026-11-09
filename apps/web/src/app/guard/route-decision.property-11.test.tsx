// Feature: web-shell-auth, Property 11: Route decisions follow the Route_Permission_Table
// Validates: Requirements 17.13, 17.15, 17.19, 18.2, 19.2, 20.10
import { PERMISSION_MATRIX, ROLES } from '@simtj/contracts';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { installSessionReader } from '../../shared/session/active-session';
import { createSessionStore } from '../../shared/session/session-store';
import { decideRoute } from './route-decision';
import { RouteGuard } from './RouteGuard';
import { ADMIN_ROUTE, ROUTE_PERMISSION_TABLE } from './route-permissions';

const permissions = [
  ...Object.values(ROUTE_PERMISSION_TABLE).map((e) => e.permission),
  ADMIN_ROUTE.permission,
];

describe('Property 11: Route decisions follow the Route_Permission_Table', () => {
  it('decideRoute is noRole, notFound or render for every role and route permission', () => {
    for (const role of [...ROLES, null]) {
      for (const permission of permissions) {
        const decision = decideRoute(role, permission);
        if (role === null) expect(decision).toBe('noRole');
        else if (PERMISSION_MATRIX[role][permission] === 'DENY') expect(decision).toBe('notFound');
        else expect(decision).toBe('render');
      }
    }
  });

  it('the guard mounts no child and sends no request for notFound and noRole', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const role of [...ROLES, null]) {
      for (const permission of permissions) {
        const { reader, writer } = createSessionStore();
        writer.setClaims({
          userSub: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
          role,
          origin: 'managedLogin',
          accessExp: 2_000_000_000,
        });
        installSessionReader(reader);
        const decision = decideRoute(role, permission);
        let mounted = 0;
        const Child = () => {
          mounted += 1;
          return <p data-testid="child" />;
        };
        const view = render(
          <MemoryRouter initialEntries={['/projects/prj-a/members']}>
            <RouteGuard
              permission={permission}
              notFound={<p data-testid="not-found" />}
              noRole={<p data-testid="no-role" />}
            >
              <Child />
            </RouteGuard>
          </MemoryRouter>,
        );
        expect(view.queryByTestId('child') !== null).toBe(decision === 'render');
        expect(view.queryByTestId('not-found') !== null).toBe(decision === 'notFound');
        expect(view.queryByTestId('no-role') !== null).toBe(decision === 'noRole');
        if (decision !== 'render') expect(mounted).toBe(0);
        view.unmount();
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    installSessionReader(null);
  });
});
