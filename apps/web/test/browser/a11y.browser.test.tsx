// axe-core WCAG 2.2 AA checks, once per Supported_Locale (task 18.2).
// Requirements: 10.6, 15.20, 18.22, 19.23, 21.12
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { PublicShell } from '../../src/app/layout/PublicShell';
import { LayoutShell } from '../../src/app/layout/LayoutShell';
import type { TitleRouteId } from '../../src/app/layout/RouteFocus';
import { SignInPage } from '../../src/app/auth/SignInPage';
import { UsersPage } from '../../src/app/admin/UsersPage';
import { MembersPage } from '../../src/app/members/MembersPage';
import { ProjectOverview } from '../../src/app/projects/ProjectOverview';
import { ProjectPicker } from '../../src/app/projects/ProjectPicker';
import { ProjectScope } from '../../src/app/projects/ProjectScope';
import {
  PROJECT_ID,
  PROJECT_NAME,
  SUPPORTED_LOCALES,
  describeViolations,
  renderBrowserScreen,
  runAxe,
  text,
} from './harness';

afterEach(() => {
  cleanup();
});

const shell = (routeId: TitleRouteId, child: ReactElement): ReactElement => (
  <LayoutShell routeId={routeId} fallbackMode="off" onSignOut={() => undefined}>
    {child}
  </LayoutShell>
);

async function expectNoViolations(): Promise<void> {
  const violations = await runAxe(document.body);
  expect(violations, describeViolations(violations)).toEqual([]);
}

describe.each(SUPPORTED_LOCALES)('axe-core, WCAG 2.2 AA, %s', (locale) => {
  it('/sign-in has no violations', async () => {
    renderBrowserScreen(
      <PublicShell routeId="signIn">
        <SignInPage />
      </PublicShell>,
      { locale, userSub: null, path: '/sign-in' },
    );
    await screen.findByRole('button', { name: text(locale, 'auth.signInButton') });
    await expectNoViolations();
  });

  describe('/sign-in with the demo password option (dev only)', () => {
    const open = async (): Promise<ReturnType<typeof renderBrowserScreen>> => {
      const screenUnderTest = renderBrowserScreen(
        <PublicShell routeId="signIn">
          <SignInPage />
        </PublicShell>,
        { locale, userSub: null, path: '/sign-in', config: { demoPasswordLogin: true } },
      );
      await screen.findByRole('button', { name: text(locale, 'auth.passwordOption') });
      return screenUnderTest;
    };
    it('option has no violations', async () => {
      await open();
      await expectNoViolations();
    });
    it('form, keyboard-only, with the generic error has no violations', async () => {
      const user = userEvent.setup();
      const s = await open();
      s.services.auth.signInWithPassword.mockResolvedValue({ kind: 'failed' });
      screen.getByRole('button', { name: text(locale, 'auth.signInButton') }).focus();
      await user.tab();
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: text(locale, 'auth.passwordOption') }),
      );
      await user.keyboard('{Enter}');
      const username = screen.getByLabelText(text(locale, 'auth.usernameLabel'));
      expect(document.activeElement).toBe(username);
      await expectNoViolations();
      await user.keyboard('demo.runner.01@demo.simtj.invalid');
      await user.tab();
      await user.keyboard('not-the-password{Enter}');
      await screen.findByText(text(locale, 'auth.passwordFailed'));
      expect(document.activeElement).toBe(
        screen.getByLabelText(text(locale, 'auth.passwordLabel')),
      );
      await expectNoViolations();
    });
  });
  it('/projects has no violations', async () => {
    renderBrowserScreen(shell('projects', <ProjectPicker />), { locale, path: '/projects' });
    await screen.findByText(PROJECT_NAME);
    await expectNoViolations();
  });

  it('the Layout_Shell has no violations', async () => {
    renderBrowserScreen(shell('overview', <h1>{PROJECT_NAME}</h1>), {
      locale,
      path: `/projects/${PROJECT_ID}`,
    });
    await screen.findByRole('navigation');
    await expectNoViolations();
  });

  describe('Members_Page', () => {
    const open = (): void => {
      renderBrowserScreen(
        shell(
          'members',
          <ProjectScope>
            <MembersPage />
          </ProjectScope>,
        ),
        {
          locale,
          path: `/projects/${PROJECT_ID}/members`,
          routePath: '/projects/:projectId/members',
        },
      );
    };

    it('list has no violations', async () => {
      open();
      await screen.findByText('Ana');
      await expectNoViolations();
    });

    it('add form has no violations', async () => {
      open();
      await userEvent.click(
        await screen.findByRole('button', { name: text(locale, 'members.addAction') }),
      );
      await screen.findByLabelText(text(locale, 'common.email'));
      await expectNoViolations();
    });

    it('open confirmation dialog has no violations', async () => {
      open();
      await userEvent.click(await screen.findByRole('button', { name: /Ana/ }));
      await screen.findByRole('alertdialog');
      await expectNoViolations();
    });
  });

  describe('Users_Page', () => {
    const open = (): void => {
      renderBrowserScreen(shell('adminUsers', <UsersPage />), { locale, path: '/admin/users' });
    };

    it('list and "Add user" form have no violations', async () => {
      open();
      await screen.findByText('sam@example.invalid');
      await screen.findByRole('heading', { name: text(locale, 'users.addHeading') });
      await expectNoViolations();
    });

    it('open confirmation dialog has no violations', async () => {
      open();
      await userEvent.click(await screen.findByRole('button', { name: /sam@example/ }));
      await screen.findByRole('alertdialog');
      await expectNoViolations();
    });
  });

  it('the open Delete_Project_Dialog has no violations', async () => {
    renderBrowserScreen(
      shell(
        'overview',
        <ProjectScope>
          <ProjectOverview />
        </ProjectScope>,
      ),
      { locale, path: `/projects/${PROJECT_ID}`, routePath: '/projects/:projectId' },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: text(locale, 'projects.deleteAction') }),
    );
    await screen.findByRole('alertdialog');
    await expectNoViolations();
  });
});
