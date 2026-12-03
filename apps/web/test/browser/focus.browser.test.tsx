// Focus and keyboard tests (task 18.4).
// Requirements: 1.3, 10.1, 10.2, 10.3, 10.5, 18.19, 18.20, 19.19, 19.20, 21.9, 21.10
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { SignInPage } from '../../src/app/auth/SignInPage';
import { UsersPage } from '../../src/app/admin/UsersPage';
import { LayoutShell } from '../../src/app/layout/LayoutShell';
import { PublicShell } from '../../src/app/layout/PublicShell';
import type { TitleRouteId } from '../../src/app/layout/RouteFocus';
import { MembersPage } from '../../src/app/members/MembersPage';
import { ProjectOverview } from '../../src/app/projects/ProjectOverview';
import { ProjectScope } from '../../src/app/projects/ProjectScope';
import { contrastRatio } from '../../src/shared/a11y/contrast';
import { PROJECT_ID, PROJECT_NAME, renderBrowserScreen, text } from './harness';

afterEach(() => {
  cleanup();
});

const shell = (routeId: TitleRouteId, child: ReactElement): ReactElement => (
  <LayoutShell routeId={routeId} fallbackMode="off" onSignOut={() => undefined}>
    {child}
  </LayoutShell>
);

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visibleFocusable(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden',
  );
}

describe('Layout_Shell focus order', () => {
  function Walker(): ReactElement {
    const navigate = useNavigate();
    return (
      <div>
        <h1>{PROJECT_NAME}</h1>
        <button
          type="button"
          onClick={() => {
            void navigate(`/projects/${PROJECT_ID}/other`);
          }}
        >
          go
        </button>
      </div>
    );
  }

  it('the skip link is the first focusable element and moves focus to #main (10.2)', async () => {
    renderBrowserScreen(shell('overview', <Walker />), { path: `/projects/${PROJECT_ID}` });
    await screen.findByRole('heading', { name: PROJECT_NAME });
    const first = visibleFocusable()[0];
    expect(first?.getAttribute('href')).toBe('#main');
    first?.focus();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement?.id).toBe('main');
  });

  it('Tab order matches the visual order across header, navigation and main (10.1)', async () => {
    renderBrowserScreen(shell('overview', <Walker />), { path: `/projects/${PROJECT_ID}` });
    await screen.findByRole('navigation');
    const order = visibleFocusable();
    const tabbed: Element[] = [];
    (document.activeElement as HTMLElement | null)?.blur();
    for (let i = 0; i < order.length; i += 1) {
      await userEvent.tab();
      if (document.activeElement !== null) tabbed.push(document.activeElement);
    }
    expect(tabbed).toEqual(order);
    // Visual order: the skip link, then the header (above), then the navigation, then main.
    const tops = order.map((el) => Math.round(el.getBoundingClientRect().top));
    const regionRank = (el: HTMLElement): number =>
      el.closest('header') ? 1 : el.closest('nav') ? 2 : el.closest('main') ? 3 : 0;
    const ranks = order.map(regionRank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(tops.length).toBe(order.length);
  });

  it('a route change focuses the view heading and updates document.title (10.3)', async () => {
    renderBrowserScreen(shell('overview', <Walker />), { path: `/projects/${PROJECT_ID}` });
    await screen.findByRole('heading', { name: PROJECT_NAME });
    await waitFor(() => {
      expect(document.title).toBe(text('en-US', 'titles.overview'));
    });
    expect(document.activeElement?.tagName).toBe('H1');
  });
});

describe('Sign-in button keyboard (1.3)', () => {
  it.each(['{Enter}', ' '])('activates with %j', async (key) => {
    const screenResult = renderBrowserScreen(
      <PublicShell routeId="signIn">
        <SignInPage />
      </PublicShell>,
      { userSub: null, path: '/sign-in' },
    );
    const button = await screen.findByRole('button', { name: text('en-US', 'auth.signInButton') });
    button.focus();
    await userEvent.keyboard(key);
    expect(screenResult.services.auth.signIn).toHaveBeenCalledTimes(1);
  });
});

describe('Sign-in demo password form keyboard (dev only, ADR-016)', () => {
  const render = (): ReturnType<typeof renderBrowserScreen> =>
    renderBrowserScreen(
      <PublicShell routeId="signIn">
        <SignInPage />
      </PublicShell>,
      { userSub: null, path: '/sign-in', config: { demoPasswordLogin: true } },
    );

  it('tabs username, password, Sign in, then the email code button, which calls signIn', async () => {
    const user = userEvent.setup();
    const s = render();
    const username = await screen.findByLabelText(text('en-US', 'auth.usernameLabel'));
    username.focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText(text('en-US', 'auth.passwordLabel')));
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: text('en-US', 'auth.passwordSubmit') }),
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: text('en-US', 'auth.emailCodeInstead') }),
    );
    await user.keyboard('{Enter}');
    expect(s.services.auth.signIn).toHaveBeenCalledTimes(1);
    expect(s.services.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('a failed attempt moves focus to the password field', async () => {
    const user = userEvent.setup();
    const s = render();
    s.services.auth.signInWithPassword.mockResolvedValue({ kind: 'failed' });
    const username = await screen.findByLabelText(text('en-US', 'auth.usernameLabel'));
    username.focus();
    await user.keyboard('someone');
    await user.click(screen.getByRole('button', { name: text('en-US', 'auth.passwordSubmit') }));
    await screen.findByText(text('en-US', 'auth.passwordFailed'));
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByLabelText(text('en-US', 'auth.passwordLabel')),
      );
    });
  });
});

describe('Focus indicator (10.5)', () => {
  it('the computed focus outline has contrast >= 3:1 against the adjacent surface', async () => {
    renderBrowserScreen(shell('overview', <h1>{PROJECT_NAME}</h1>), {
      path: `/projects/${PROJECT_ID}`,
    });
    await screen.findByRole('navigation');
    const link =
      visibleFocusable().find((el) => el.tagName === 'A' && el.getAttribute('href') !== '#main') ??
      visibleFocusable()[0];
    expect(link).toBeDefined();
    await userEvent.tab(); // keyboard focus makes :focus-visible match
    (link as HTMLElement).focus();
    const style = getComputedStyle(link as HTMLElement);
    const outline = style.outlineColor;
    expect(parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
    const surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
    const rgb = (value: string): [number, number, number] => {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value);
      return [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])];
    };
    expect(contrastRatio(rgb(outline), surface)).toBeGreaterThanOrEqual(3);
  });
});

describe('Confirmation dialogs keep focus (18.19, 18.20, 19.19, 19.20, 21.9, 21.10)', () => {
  async function expectDialogFocus(opener: HTMLElement): Promise<void> {
    await userEvent.click(opener);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    const name = dialog.getAttribute('aria-labelledby');
    expect(document.getElementById(name ?? '')?.textContent.length ?? 0).toBeGreaterThan(0);
    // Focus stays inside while tabbing past the last control.
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    // Escape returns focus to the opener.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
    // Cancel returns focus to the opener too.
    await userEvent.click(opener);
    await userEvent.click(
      await screen.findByRole('button', { name: text('en-US', 'common.cancel') }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  }

  it('Members_Page remove confirmation', async () => {
    renderBrowserScreen(
      shell(
        'members',
        <ProjectScope>
          <MembersPage />
        </ProjectScope>,
      ),
      { path: `/projects/${PROJECT_ID}/members`, routePath: '/projects/:projectId/members' },
    );
    await expectDialogFocus(await screen.findByRole('button', { name: /Ana/ }));
  });

  it('Users_Page disable confirmation', async () => {
    renderBrowserScreen(shell('adminUsers', <UsersPage />), { path: '/admin/users' });
    await expectDialogFocus(await screen.findByRole('button', { name: /sam@example/ }));
  });

  it('Delete_Project_Dialog', async () => {
    renderBrowserScreen(
      shell(
        'overview',
        <ProjectScope>
          <ProjectOverview />
        </ProjectScope>,
      ),
      { path: `/projects/${PROJECT_ID}`, routePath: '/projects/:projectId' },
    );
    await expectDialogFocus(
      await screen.findByRole('button', { name: text('en-US', 'projects.deleteAction') }),
    );
  });
});
