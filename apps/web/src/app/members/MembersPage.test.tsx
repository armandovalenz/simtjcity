// Unit tests for the Members_Page (task 15.14).
// Requirements: 18.3 to 18.7, 18.10 to 18.15, 18.17, 18.18, 18.21
import { FIELD_ERROR_ENTRY_CODES } from '@simtj/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce } from '../../shared/a11y/announce';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import {
  USER_A,
  USER_B,
  USER_C,
  createRouter,
  errorResponse,
  memberFixture,
  page,
  polyfillDialog,
  projectFixture,
  renderScreen,
  userFixture,
  type RouteHandler,
} from '../testing';
import { ProjectScope } from '../projects/ProjectScope';
import { MembersPage } from './MembersPage';

vi.mock('../../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

const ID = 'prj-zona';
const TYPED = 'typed.person@example.invalid';

beforeEach(() => {
  polyfillDialog();
});
afterEach(() => {
  vi.clearAllMocks();
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function membersScreen(table: Record<string, RouteHandler>) {
  const s = renderScreen(
    <Routes>
      <Route
        path="/projects/:projectId/members"
        element={
          <ProjectScope>
            <MembersPage />
          </ProjectScope>
        }
      />
    </Routes>,
    {
      path: `/projects/${ID}/members`,
      responder: createRouter({
        'GET /projects/:projectId': () => jsonResponse(200, projectFixture(ID, 'Zona Rio')),
        'GET /admin/users': () => page([]),
        ...table,
      }),
    },
  );
  return s;
}

const noMembers = { 'GET /projects/:projectId/members': () => page([]) };

async function openForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Add member' }));
  return screen.findByLabelText('Email');
}

describe('MembersPage list', () => {
  it('falls back to userSub, "Role not available" and formats addedAt (18.3, 18.4, 18.5)', async () => {
    membersScreen({
      'GET /projects/:projectId/members': () =>
        page([
          memberFixture(USER_B, { email: null, displayName: null, role: null }),
          memberFixture(USER_C, { email: 'ana@example.invalid', displayName: 'Ana', role: 'simtj-player' }),
        ]),
    });
    expect(await screen.findByText(USER_B)).toBeTruthy();
    expect(screen.getByText('Role not available')).toBeTruthy();
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(screen.getByText('ana@example.invalid')).toBeTruthy();
    expect(screen.getByText('3D Player')).toBeTruthy();
    expect(screen.getAllByText(/2026/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: `Remove ${USER_B}` })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Ana' })).toBeTruthy();
  });

  it('loads the next page on "Load more" (18.6)', async () => {
    const user = userEvent.setup();
    membersScreen({
      'GET /projects/:projectId/members': ({ query }) =>
        query.get('cursor') === null
          ? page([memberFixture(USER_B, { displayName: 'First' })], 'next')
          : page([memberFixture(USER_C, { displayName: 'Second' })]),
    });
    await screen.findByText('First');
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('Second');
    expect(screen.getByText('First')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('shows the empty state (18.7)', async () => {
    membersScreen(noMembers);
    expect(await screen.findByText('This project has no members yet.')).toBeTruthy();
  });
});

describe('MembersPage add member', () => {
  it('shows a field error and sends nothing for an invalid email (18.10)', async () => {
    const user = userEvent.setup();
    const s = membersScreen(noMembers);
    const input = await openForm(user);
    await user.type(input, 'not-an-email');
    await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
    await screen.findByRole('alert');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? '')?.textContent).not.toBe('');
    expect(s.requests('POST', `/projects/${ID}/members`)).toHaveLength(0);
  });

  it('offers only enabled non-members, ordered by email (18.8)', async () => {
    const user = userEvent.setup();
    membersScreen({
      'GET /projects/:projectId/members': () => page([memberFixture(USER_B)]),
      'GET /admin/users': () =>
        page([
          userFixture(USER_C, 'zed@example.invalid'),
          userFixture(USER_B, 'member@example.invalid'),
          userFixture(USER_A, 'amy@example.invalid'),
          userFixture('3e9b4f6b-9d7b-4a5e-8c4d-5f6a7b8c9d0e', 'off@example.invalid', { enabled: false }),
        ]),
    });
    await openForm(user);
    const picker = await screen.findByLabelText('Allowlist user');
    await waitFor(() => {
      expect(within(picker).getAllByRole('option').length).toBe(3);
    });
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Select a user',
      'amy@example.invalid',
      'zed@example.invalid',
    ]);
  });

  it('201 clears the input, reloads the list and announces (18.11)', async () => {
    const user = userEvent.setup();
    const members: Record<string, unknown>[] = [];
    membersScreen({
      'GET /projects/:projectId/members': () => page(members),
      'POST /projects/:projectId/members': () => {
        members.push(memberFixture(USER_C, { displayName: 'New person' }));
        return jsonResponse(201, {
          schemaVersion: '1.0.0',
          projectId: ID,
          userSub: USER_C,
          addedBy: USER_A,
          addedAt: '2026-10-30T20:00:00Z',
        });
      },
    });
    const input = await openForm(user);
    await user.type(input, TYPED);
    await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
    await screen.findByText('New person');
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('');
    expect(announce).toHaveBeenCalledWith('Member added.');
  });

  it('200 shows the already-member text and leaves the list unchanged (18.12)', async () => {
    const user = userEvent.setup();
    membersScreen({
      'GET /projects/:projectId/members': () => page([memberFixture(USER_B, { displayName: 'Existing' })]),
      'POST /projects/:projectId/members': () =>
        jsonResponse(200, {
          schemaVersion: '1.0.0',
          projectId: ID,
          userSub: USER_B,
          addedBy: USER_A,
          addedAt: '2026-10-30T20:00:00Z',
        }),
    });
    const input = await openForm(user);
    await user.type(input, TYPED);
    await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
    await screen.findByText('This person is already a member.');
    expect(screen.getAllByText('Existing')).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it.each(['USER_NOT_ALLOWLISTED', 'NOT_FOUND'] as const)(
    '%s shows the allowlist text with a link to /admin/users (18.13)',
    async (code) => {
      const user = userEvent.setup();
      membersScreen({
        ...noMembers,
        'POST /projects/:projectId/members': () => errorResponse(code),
      });
      const input = await openForm(user);
      await user.type(input, TYPED);
      await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
      await screen.findByText(/This email is not on the allowlist/);
      expect(screen.getByRole('link', { name: 'Go to Users' }).getAttribute('href')).toBe('/admin/users');
    },
  );

  // AMBIGUOUS_EMAIL is not yet in the contracts' field-error codes (gap recorded in FEAT-006).
  it.skipIf(!FIELD_ERROR_ENTRY_CODES.includes('AMBIGUOUS_EMAIL' as never))(
    'AMBIGUOUS_EMAIL shows the 18.14 text next to the input (18.14)',
    async () => {
      const user = userEvent.setup();
      membersScreen({
        ...noMembers,
        'POST /projects/:projectId/members': () =>
          errorResponse('VALIDATION_ERROR', [{ path: '/email', code: 'AMBIGUOUS_EMAIL' }]),
      });
      const input = await openForm(user);
      await user.type(input, TYPED);
      await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
      const text = await screen.findByText('More than one user has this email. Contact support.');
      expect(text.closest('span')?.id).toBe(input.getAttribute('aria-describedby'));
    },
  );

  it('a 500 leaves the list unchanged and announces nothing (18.21)', async () => {
    const user = userEvent.setup();
    membersScreen({
      'GET /projects/:projectId/members': () => page([memberFixture(USER_B, { displayName: 'Existing' })]),
      'POST /projects/:projectId/members': () => errorResponse('INTERNAL_ERROR'),
    });
    const input = await openForm(user);
    await user.type(input, TYPED);
    await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
    await screen.findByRole('alert');
    expect(screen.getAllByText('Existing')).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('keeps the typed email in component state only (18.15)', async () => {
    const user = userEvent.setup();
    const s = membersScreen({
      ...noMembers,
      'POST /projects/:projectId/members': () => errorResponse('INTERNAL_ERROR'),
    });
    const input = await openForm(user);
    await user.type(input, TYPED);
    await user.click(screen.getAllByRole('button', { name: 'Add member' }).at(-1) as HTMLElement);
    await screen.findByRole('alert');
    const leaked = JSON.stringify({
      log: s.logger.entries,
      bus: [s.bus.get('project.active'), s.bus.get('map.view'), s.bus.get('editor.runGate')],
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
      urls: s.fake.calls.map((c) => c.url),
      headers: s.fake.calls.map((c) => c.headers),
    });
    expect(leaked).not.toContain(TYPED);
    // The only request that carries it is the POST body.
    expect(s.requests('POST', `/projects/${ID}/members`)[0]?.body).toContain(TYPED);
  });
});

describe('MembersPage remove', () => {
  const row = { 'GET /projects/:projectId/members': () => page([memberFixture(USER_B, { displayName: 'Ana' })]) };

  it('Cancel sends nothing (18.17, 18.18)', async () => {
    const user = userEvent.setup();
    const s = membersScreen(row);
    await user.click(await screen.findByRole('button', { name: 'Remove Ana' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Remove Ana from this project? They will lose access to it.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(s.requests('DELETE', `/projects/${ID}/members`)).toHaveLength(0);
    expect(screen.getByText('Ana')).toBeTruthy();
  });

  it('removes the row and announces on 204 (18.17)', async () => {
    const user = userEvent.setup();
    const s = membersScreen({
      ...row,
      'DELETE /projects/:projectId/members/:userSub': () => new Response(null, { status: 204 }),
    });
    await user.click(await screen.findByRole('button', { name: 'Remove Ana' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByText('Ana')).toBeNull();
    });
    expect(s.requests('DELETE', `/projects/${ID}/members/${USER_B}`)).toHaveLength(1);
    expect(announce).toHaveBeenCalledWith('Member removed.');
  });
});
