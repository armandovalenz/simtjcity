// Unit tests for the Project_Picker and the G2 gate (tasks 15.2, 15.3).
// Requirements: 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import {
  USER_A,
  USER_B,
  createRouter,
  errorResponse,
  page,
  projectFixture,
  renderScreen,
  type RouteHandler,
} from '../testing';
import { ProjectPicker } from './ProjectPicker';

vi.mock('../../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function picker() {
  return (
    <Routes>
      <Route path="/projects" element={<ProjectPicker />} />
      <Route path="/projects/:projectId" element={<p data-testid="overview" />} />
    </Routes>
  );
}

const listOf =
  (...names: string[]): RouteHandler =>
  () =>
    page(names.map((n, i) => projectFixture(`prj-${String(i + 1)}`, n)));

describe('ProjectPicker', () => {
  it('lists the projects in server order (7.1)', async () => {
    renderScreen(picker(), {
      path: '/projects',
      responder: createRouter({ 'GET /projects': listOf('Zeta', 'Alpha', 'Mid') }),
    });
    await screen.findByRole('button', { name: 'Mid' });
    const names = screen
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((name) => name !== 'Create project');
    expect(names).toEqual(['Zeta', 'Alpha', 'Mid']);
  });

  it('shows "Load more" while nextCursor is non-null and appends the next page (7.7)', async () => {
    const user = userEvent.setup();
    const s = renderScreen(picker(), {
      role: 'simtj-player',
      path: '/projects',
      responder: createRouter({
        'GET /projects': ({ query }) =>
          query.get('cursor') === null
            ? page([projectFixture('prj-1', 'First')], 'c1')
            : page([projectFixture('prj-2', 'Second')]),
      }),
    });
    await screen.findByRole('button', { name: 'First' });
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByRole('button', { name: 'Second' });
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    // Both pages joined the Visible_Project set.
    expect([...s.reader.getSnapshot().visibleProjectIds].sort()).toEqual(['prj-1', 'prj-2']);
  });

  it('selecting a project sets it active and opens its overview (7.3)', async () => {
    const user = userEvent.setup();
    const s = renderScreen(picker(), {
      path: '/projects',
      responder: createRouter({ 'GET /projects': listOf('Alpha') }),
    });
    await user.click(await screen.findByRole('button', { name: 'Alpha' }));
    expect(s.setProjectActive).toHaveBeenCalledWith({ projectId: 'prj-1' });
    expect(s.reader.getSnapshot().activeProjectId).toBe('prj-1');
    expect(s.location()).toBe('/projects/prj-1');
  });

  it('shows the Admin empty state with the create control (7.5, 7.7)', async () => {
    renderScreen(picker(), {
      role: 'simtj-admin',
      path: '/projects',
      responder: createRouter({ 'GET /projects': () => page([]) }),
    });
    expect(await screen.findByText('No projects yet. Create the first one.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
  });

  it.each(['simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'] as const)(
    'shows the member empty state and no create control for %s (7.8, 7.9)',
    async (role) => {
      renderScreen(picker(), {
        role,
        path: '/projects',
        responder: createRouter({ 'GET /projects': () => page([]) }),
      });
      expect(
        await screen.findByText(
          "You aren't a member of any project yet. Ask your administrator to add you.",
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
      expect(screen.queryByLabelText('Project name')).toBeNull();
    },
  );

  it('creates a project and opens it on 201 (7.10)', async () => {
    const user = userEvent.setup();
    const s = renderScreen(picker(), {
      path: '/projects',
      responder: createRouter({
        'GET /projects': () => page([]),
        'POST /projects': () =>
          new Response(JSON.stringify(projectFixture('prj-new', 'New one')), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          }),
      }),
    });
    await screen.findByText('No projects yet. Create the first one.');
    await user.type(screen.getByLabelText('Project name'), 'New one');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => {
      expect(s.location()).toBe('/projects/prj-new');
    });
    expect(s.requests('POST', '/projects')).toHaveLength(1);
  });

  it('keeps the name and adds nothing when creation fails (7.11)', async () => {
    const user = userEvent.setup();
    renderScreen(picker(), {
      path: '/projects',
      responder: createRouter({
        'GET /projects': () => page([]),
        'POST /projects': () => errorResponse('INTERNAL_ERROR'),
      }),
    });
    await screen.findByText('No projects yet. Create the first one.');
    await user.type(screen.getByLabelText('Project name'), 'Keep me');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText<HTMLInputElement>('Project name').value).toBe('Keep me');
    expect(screen.getByText('No projects yet. Create the first one.')).toBeTruthy();
    expect(screen.queryByText('Keep me', { selector: 'button' })).toBeNull();
  });

  it('sends nothing when the name is empty (5.8)', async () => {
    const user = userEvent.setup();
    const s = renderScreen(picker(), {
      path: '/projects',
      responder: createRouter({ 'GET /projects': () => page([]) }),
    });
    await screen.findByText('No projects yet. Create the first one.');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    await screen.findByRole('alert');
    expect(s.requests('POST', '/projects')).toHaveLength(0);
  });

  it('refetches when the Current_Role changes (7.12)', async () => {
    const s = renderScreen(picker(), {
      role: 'simtj-player',
      path: '/projects',
      responder: createRouter({ 'GET /projects': listOf('Alpha') }),
    });
    await screen.findByRole('button', { name: 'Alpha' });
    expect(s.requests('GET', '/projects')).toHaveLength(1);
    // Same order as the Auth_Module's role change: publish the role, then clear the cache (17.20).
    act(() => {
      s.writer.setClaims({
        userSub: USER_A,
        role: 'simtj-admin',
        origin: 'managedLogin',
        accessExp: 2_000_000_000,
      });
      s.api.clearCache();
    });
    await waitFor(() => {
      expect(s.requests('GET', '/projects')).toHaveLength(2);
    });
  });
});

// G2 gate (7.2, 7.6): a fake API that knows two users. It answers from the access token only.
describe('G2 gate: project visibility follows the access token', () => {
  const visible: Record<string, string[]> = {
    [USER_A]: ['Runner project'],
    [USER_B]: ['Other user project'],
  };
  const api = createRouter({
    'GET /projects': ({ call }) => {
      const sub = (call.headers['Authorization'] ?? '').replace('Bearer access-token-of-', '');
      if (!(sub in visible)) return errorResponse('UNAUTHENTICATED');
      return page(
        (visible[sub] ?? []).map((n, i) => projectFixture(`prj-${sub.slice(0, 2)}${String(i)}`, n)),
      );
    },
  });

  it('a Scenario Runner sees exactly what the API returns for its userSub and sends only the token (7.2)', async () => {
    const s = renderScreen(picker(), {
      role: 'simtj-scenario-runner',
      userSub: USER_A,
      path: '/projects',
      responder: api,
    });
    await screen.findByRole('button', { name: 'Runner project' });
    expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
    const [call] = s.requests('GET', '/projects');
    expect(call?.headers['Authorization']).toBe(`Bearer access-token-of-${USER_A}`);
    expect(call?.url).not.toContain(USER_A);
    expect(call?.body).toBeUndefined();
    expect(Object.keys(call?.headers ?? {}).sort()).toEqual(['Authorization', 'X-Correlation-Id']);
  });

  it('an Admin sees every project the API returns and the "Create project" control (7.7)', async () => {
    renderScreen(picker(), {
      role: 'simtj-admin',
      userSub: USER_B,
      path: '/projects',
      responder: api,
    });
    await screen.findByRole('button', { name: 'Other user project' });
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
  });

  it("after sign-out a second user in the same tab sees none of the first user's projects (7.6)", async () => {
    const first = renderScreen(picker(), {
      role: 'simtj-scenario-runner',
      userSub: USER_A,
      path: '/projects',
      responder: api,
    });
    await screen.findByRole('button', { name: 'Runner project' });
    first.unmount();
    first.writer.setClaims(null); // sign-out clears the session and the Visible_Project set
    expect(first.reader.getSnapshot().visibleProjectIds.size).toBe(0);
    cleanup();

    const second = renderScreen(picker(), {
      role: 'simtj-player',
      userSub: USER_B,
      path: '/projects',
      responder: api,
    });
    await screen.findByRole('button', { name: 'Other user project' });
    expect(screen.queryByText('Runner project')).toBeNull();
    expect(second.reader.getSnapshot().visibleProjectIds.size).toBe(1);
  });
});
