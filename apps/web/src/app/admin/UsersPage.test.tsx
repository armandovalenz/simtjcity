// Unit tests for the Users_Page (task 15.17).
// Requirements: 19.3, 19.5, 19.7, 19.9, 19.10, 19.12, 19.16, 19.17, 19.18, 19.21, 19.22, 19.24, 19.25
import { ROLES } from '@simtj/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce } from '../../shared/a11y/announce';
import esMX from '../../shared/i18n/es-MX.json';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import {
  USER_B,
  USER_C,
  createRouter,
  errorResponse,
  page,
  polyfillDialog,
  renderScreen,
  userFixture,
  type RouteHandler,
  type ScreenOptions,
} from '../testing';
import { UsersPage } from './UsersPage';

vi.mock('../../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

const AMY = 'amy@example.invalid';
const BOB = 'bob@example.invalid';
const TYPED = 'new.person@example.invalid';

beforeEach(() => {
  polyfillDialog();
});
afterEach(() => {
  vi.clearAllMocks();
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function usersScreen(table: Record<string, RouteHandler>, o: Partial<ScreenOptions> = {}) {
  return renderScreen(<UsersPage />, {
    path: '/admin/users',
    responder: createRouter(table),
    ...o,
  });
}

const rowOf = (email: string): HTMLElement => {
  const row = screen.getByText(email).closest('tr');
  if (row === null) throw new Error('no row');
  return row;
};

const twoUsers = {
  'GET /admin/users': () =>
    page([
      userFixture(USER_B, AMY, { role: 'simtj-player', lastSignInAt: '2026-10-31T10:00:00Z' }),
      userFixture(USER_C, BOB, { role: 'simtj-scenario-runner', enabled: false }),
    ]),
};

async function fillAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  email: string,
  role: string,
) {
  await screen.findByRole('heading', { name: 'Add user' });
  if (email !== '') await user.type(screen.getByLabelText('Email'), email);
  if (role !== '') await user.selectOptions(screen.getByLabelText('Role'), role);
  await user.click(screen.getByRole('button', { name: 'Add user' }));
}

describe('UsersPage list', () => {
  it('shows email, role, status and last sign-in, with "Not available" when missing (19.3, 19.4)', async () => {
    usersScreen(twoUsers);
    await screen.findByText(AMY);
    const amy = within(rowOf(AMY));
    expect(amy.getByText('Enabled')).toBeTruthy();
    expect(amy.getAllByText('3D Player').length).toBeGreaterThan(0);
    const bob = within(rowOf(BOB));
    expect(bob.getByText('Disabled')).toBeTruthy();
    expect(bob.getByText('Not available')).toBeTruthy();
  });

  it('loads the next page on "Load more" (19.5)', async () => {
    const user = userEvent.setup();
    usersScreen({
      'GET /admin/users': ({ query }) =>
        query.get('cursor') === null
          ? page([userFixture(USER_B, AMY)], 'more')
          : page([userFixture(USER_C, BOB)]),
    });
    await screen.findByText(AMY);
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText(BOB);
    expect(screen.getByText(AMY)).toBeTruthy();
  });

  it('shows the SES sandbox note only while emailSandbox is true (19.24)', async () => {
    usersScreen(twoUsers, { config: { emailSandbox: true } });
    expect(
      await screen.findByText(/Test mode: a new user also needs their email verified/),
    ).toBeTruthy();
    cleanup();
    usersScreen(twoUsers, { config: { emailSandbox: false } });
    await screen.findByText(AMY);
    expect(screen.queryByText(/Test mode/)).toBeNull();
  });

  it('shows the four es-MX role names in es-MX (19.25)', async () => {
    usersScreen(twoUsers, { locale: 'es-MX' });
    await screen.findByText(AMY);
    const select = screen.getByLabelText(esMX.common.role);
    const names = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    for (const role of ROLES) {
      expect(names).toContain(esMX.roles[role]);
    }
    expect(screen.queryByText('Scenario Admin')).toBeNull();
  });
});

describe('UsersPage add user', () => {
  it('shows field errors and sends nothing for an invalid email (19.7)', async () => {
    const user = userEvent.setup();
    const s = usersScreen(twoUsers);
    await fillAndSubmit(user, 'not-an-email', 'simtj-player');
    await screen.findByRole('alert');
    expect(s.requests('POST', '/admin/users')).toHaveLength(0);
  });

  it('shows field errors and sends nothing when no Role is chosen (19.7)', async () => {
    const user = userEvent.setup();
    const s = usersScreen(twoUsers);
    await fillAndSubmit(user, TYPED, '');
    await screen.findByRole('alert');
    expect(s.requests('POST', '/admin/users')).toHaveLength(0);
  });

  it('201 clears the form, reloads and announces "User added." (19.9)', async () => {
    const user = userEvent.setup();
    const users = [userFixture(USER_B, AMY)];
    const s = usersScreen({
      'GET /admin/users': () => page(users),
      'POST /admin/users': () => {
        users.push(userFixture(USER_C, TYPED));
        return jsonResponse(201, userFixture(USER_C, TYPED));
      },
    });
    await fillAndSubmit(user, TYPED, 'simtj-scenario-runner');
    await screen.findByText(TYPED, { selector: 'td' });
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('');
    expect(announce).toHaveBeenCalledWith('User added.');
    expect(s.requests('GET', '/admin/users').length).toBeGreaterThanOrEqual(2);
  });

  it('a 200 reply shows the already-listed text (19.10)', async () => {
    const user = userEvent.setup();
    usersScreen({
      ...twoUsers,
      'POST /admin/users': () => jsonResponse(200, userFixture(USER_B, AMY)),
    });
    await fillAndSubmit(user, AMY, 'simtj-player');
    await screen.findByText('This email is already on the allowlist.');
    expect(announce).not.toHaveBeenCalled();
  });

  it('409 ROLE_CONFLICT shows the already-listed text with the list unchanged (19.10)', async () => {
    const user = userEvent.setup();
    usersScreen({ ...twoUsers, 'POST /admin/users': () => errorResponse('ROLE_CONFLICT') });
    await fillAndSubmit(user, AMY, 'simtj-scenario-admin');
    await screen.findByText('This email is already on the allowlist.');
    expect(screen.getAllByText(AMY)).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('keeps emails in component state only (19.22)', async () => {
    const user = userEvent.setup();
    const s = usersScreen({
      ...twoUsers,
      'POST /admin/users': () => errorResponse('INTERNAL_ERROR'),
    });
    await fillAndSubmit(user, TYPED, 'simtj-player');
    await screen.findAllByRole('alert');
    const leaked = JSON.stringify({
      log: s.logger.entries,
      bus: [s.bus.get('project.active'), s.bus.get('map.view'), s.bus.get('editor.runGate')],
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
      urls: s.fake.calls.map((c) => c.url),
      headers: s.fake.calls.map((c) => c.headers),
    });
    expect(leaked).not.toContain(TYPED);
  });
});

describe('UsersPage row actions', () => {
  it('changes a role from the response and announces it (19.12)', async () => {
    const user = userEvent.setup();
    const s = usersScreen({
      ...twoUsers,
      'PUT /admin/users/:userSub/role': ({ params, body }) =>
        jsonResponse(
          200,
          userFixture(params['userSub'] ?? '', AMY, {
            role: (body as { role: 'simtj-scenario-admin' }).role,
          }),
        ),
    });
    await screen.findByText(AMY);
    await user.selectOptions(
      screen.getByLabelText(`Change role for ${AMY}`),
      'simtj-scenario-admin',
    );
    await waitFor(() => {
      expect(announce).toHaveBeenCalledWith(
        "Role changed. It takes effect at the user's next sign-in or within 1 hour.",
      );
    });
    expect(screen.getByLabelText<HTMLSelectElement>(`Change role for ${AMY}`).value).toBe(
      'simtj-scenario-admin',
    );
    expect(s.requests('PUT', `/admin/users/${USER_B}/role`)).toHaveLength(1);
  });

  it('disables after a confirmation and updates the status (19.14, 19.16)', async () => {
    const user = userEvent.setup();
    usersScreen({
      ...twoUsers,
      'POST /admin/users/:userSub/disable': ({ params }) =>
        jsonResponse(200, userFixture(params['userSub'] ?? '', AMY, { enabled: false })),
    });
    await screen.findByText(AMY);
    await user.click(screen.getByRole('button', { name: `Disable ${AMY}` }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain(
      `Disable ${AMY}? They will be signed out everywhere and can't sign in until enabled again.`,
    );
    await user.click(within(dialog).getByRole('button', { name: 'Disable' }));
    await waitFor(() => {
      expect(within(rowOf(AMY)).getByText('Disabled')).toBeTruthy();
    });
    expect(announce).toHaveBeenCalledWith('User disabled and signed out.');
  });

  it('enables after a confirmation and updates the status (19.15, 19.17)', async () => {
    const user = userEvent.setup();
    usersScreen({
      ...twoUsers,
      'POST /admin/users/:userSub/enable': ({ params }) =>
        jsonResponse(200, userFixture(params['userSub'] ?? '', BOB, { enabled: true })),
    });
    await screen.findByText(BOB);
    await user.click(screen.getByRole('button', { name: `Enable ${BOB}` }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Enable' }),
    );
    await waitFor(() => {
      expect(within(rowOf(BOB)).getByText('Enabled')).toBeTruthy();
    });
    expect(announce).toHaveBeenCalledWith('User enabled.');
  });

  it('Cancel sends nothing (19.19)', async () => {
    const user = userEvent.setup();
    const s = usersScreen(twoUsers);
    await screen.findByText(AMY);
    await user.click(screen.getByRole('button', { name: `Disable ${AMY}` }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(s.requests('POST', '/admin/users')).toHaveLength(0);
  });

  it('409 LAST_ADMIN leaves the row unchanged and shows the 19.18 text (19.18, 19.21)', async () => {
    const user = userEvent.setup();
    usersScreen({
      ...twoUsers,
      'POST /admin/users/:userSub/disable': () => errorResponse('LAST_ADMIN'),
    });
    await screen.findByText(AMY);
    await user.click(screen.getByRole('button', { name: `Disable ${AMY}` }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable' }),
    );
    await screen.findByText(
      "You can't remove the last enabled Admin. Add or enable another Admin first.",
    );
    expect(within(rowOf(AMY)).getByText('Enabled')).toBeTruthy();
    expect(announce).not.toHaveBeenCalled();
  });

  it('a failed role change leaves the select on the stored role (19.21)', async () => {
    const user = userEvent.setup();
    usersScreen({
      ...twoUsers,
      'PUT /admin/users/:userSub/role': () => errorResponse('LAST_ADMIN'),
    });
    await screen.findByText(AMY);
    await user.selectOptions(
      screen.getByLabelText(`Change role for ${AMY}`),
      'simtj-scenario-admin',
    );
    await screen.findByRole('alert');
    expect(screen.getByLabelText<HTMLSelectElement>(`Change role for ${AMY}`).value).toBe(
      'simtj-player',
    );
    expect(announce).not.toHaveBeenCalled();
  });
});
