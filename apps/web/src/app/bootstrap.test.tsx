// Unit tests for bootstrap and the routes (task 15.20).
// Requirements: 13.1, 13.3, 17.15, 17.16
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../shared/api/testing';
import { installEventBus } from '../shared/events/use-bus';
import type { LocaleEnvironment } from '../shared/i18n/i18n';
import { createRecordingLogger } from '../shared/logging/testing';
import { installAccessTokenSource } from '../shared/session/access-token';
import { installSessionReader } from '../shared/session/active-session';
import { bootstrap, cspViolationFields } from './bootstrap';
import { AppRoutes } from './routes';
import { TEST_RUNTIME_CONFIG, createRouter, renderScreen } from './testing';

vi.mock('../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

const ENGLISH: LocaleEnvironment = {
  storage: null,
  languages: ['en-US'],
  document: { documentElement: { lang: '' } as HTMLElement },
};
const NOT_CONFIGURED = 'SimTJ City is not configured for this environment.';

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    act(() => {
      root.unmount();
    });
  cleanup();
  document.body.innerHTML = '';
  installSessionReader(null);
  installEventBus(null);
  installAccessTokenSource(null);
});

function mountPoint(): HTMLElement {
  const el = document.createElement('div');
  document.body.append(el);
  return el;
}

async function boot(container: HTMLElement, fetchFn: typeof fetch): Promise<void> {
  let root: Root | undefined;
  await act(async () => {
    root = await bootstrap(container, {
      fetchFn,
      logger: createRecordingLogger(),
      initialEntries: ['/projects'],
      localeEnvironment: ENGLISH,
    });
  });
  if (root !== undefined) roots.push(root);
}

describe('bootstrap: invalid Runtime_Config (13.3)', () => {
  const cases: Array<[string, () => Response | Promise<Response>]> = [
    ['missing (network error)', () => Promise.reject(new TypeError('network'))],
    ['404', () => new Response('', { status: 404 })],
    ['non-JSON', () => new Response('<html>not json</html>', { status: 200 })],
    [
      'invalid',
      () => jsonResponse(200, { ...TEST_RUNTIME_CONFIG, apiBaseUrl: 'http://insecure.invalid' }),
    ],
    ['unknown key', () => jsonResponse(200, { ...TEST_RUNTIME_CONFIG, extra: 1 })],
  ];

  it.each(cases)('%s renders only the config error page and no route', async (_name, respond) => {
    const calls: string[] = [];
    const fetchFn = ((input: Parameters<typeof fetch>[0]) => {
      calls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return Promise.resolve(respond());
    }) as typeof fetch;
    const container = mountPoint();
    await boot(container, fetchFn);
    expect(container.textContent).toContain(NOT_CONFIGURED);
    expect(container.querySelector('header, nav, button, a')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/config.json');
    expect(document.documentElement.lang).toBe('en-US');
  });
});

describe('bootstrap: valid Runtime_Config', () => {
  it('renders no route element before the config resolves (13.1)', async () => {
    let release: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const container = mountPoint();
    let booted: Promise<void> | undefined;
    act(() => {
      booted = boot(container, () => pending);
    });
    expect(container.innerHTML).toBe('');
    await act(async () => {
      release(jsonResponse(200, TEST_RUNTIME_CONFIG));
      await booted;
    });
    // With no session the guard sends the visitor to the Sign_In_Page.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign in with email' })).toBeTruthy();
    });
    expect(container.textContent).not.toContain(NOT_CONFIGURED);
  });
});

describe('routes with a session that has no Role (17.15, 17.16)', () => {
  const paths = [
    '/projects',
    '/projects/prj-a',
    '/projects/prj-a/members',
    '/admin/users',
    '/projects/prj-a/editor',
    '/anything/else',
  ];

  it.each(paths)(
    '%s renders the No_Role_Page with sign-out and the language switcher',
    async (path) => {
      const user = userEvent.setup();
      const onSignOut = vi.fn();
      const s = renderScreen(<AppRoutes fallbackMode="off" onSignOut={onSignOut} />, {
        role: null,
        path,
        responder: createRouter({}),
      });
      expect(
        await screen.findByText('Your account has no SimTJ City role. Ask your administrator.'),
      ).toBeTruthy();
      expect(screen.getByLabelText('Language')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: /account menu/i }));
      await user.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(onSignOut).toHaveBeenCalledTimes(1);
      // No project, study area, scenario, run or membership request was made (17.16).
      expect(s.fake.calls).toHaveLength(0);
    },
  );
});

describe('routes: unknown path', () => {
  it('renders the Not_Found_Page for a signed-in user (13.3)', async () => {
    renderScreen(<AppRoutes fallbackMode="off" onSignOut={vi.fn()} />, {
      role: 'simtj-player',
      path: '/no/such/page',
      responder: createRouter({}),
    });
    expect(await screen.findByRole('heading', { name: 'Page not found.' })).toBeTruthy();
  });

  it('keeps /admin/users and the members route away from non-Admins (17.13)', async () => {
    const s = renderScreen(<AppRoutes fallbackMode="off" onSignOut={vi.fn()} />, {
      role: 'simtj-scenario-admin',
      path: '/admin/users',
      responder: createRouter({}),
    });
    expect(await screen.findByRole('heading', { name: 'Page not found.' })).toBeTruthy();
    expect(s.fake.calls).toHaveLength(0);
  });
});

describe('cspViolationFields (14.2)', () => {
  it('keeps the directive and the blocked origin only', () => {
    expect(
      cspViolationFields({
        violatedDirective: "connect-src 'self' https://api.example.invalid",
        blockedURI: 'https://evil.example.invalid/path?token=secret',
      }),
    ).toEqual({
      failureCategory: 'CSP_VIOLATION',
      directive: 'connect-src',
      blockedOrigin: 'https://evil.example.invalid',
    });
    expect(cspViolationFields({ violatedDirective: 'script-src', blockedURI: 'inline' })).toEqual({
      failureCategory: 'CSP_VIOLATION',
      directive: 'script-src',
      blockedOrigin: 'inline',
    });
  });
});
