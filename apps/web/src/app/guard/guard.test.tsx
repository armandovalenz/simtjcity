// Unit tests for the Route_Guard and ProjectContext (task 11.7).
// Requirements: 3.1, 3.2, 3.4, 7.4, 17.13, 17.19, 18.2
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../shared/api/api-client';
import { createFakeFetch, jsonResponse, TEST_API_BASE_URL } from '../../shared/api/testing';
import { ApiClientProvider } from '../../shared/api/use-api-client';
import { I18nProvider, type LocaleEnvironment } from '../../shared/i18n/i18n';
import { projectFixture } from '../testing';
import { createRecordingLogger } from '../../shared/logging/testing';
import { installSessionReader } from '../../shared/session/active-session';
import { createSessionStore, type SessionWriter } from '../../shared/session/session-store';
import { RETURN_TO_KEY } from '../auth/auth-module';
import { ProjectContextProvider } from './project-context';
import { RouteGuard } from './RouteGuard';

const ENGLISH: LocaleEnvironment = {
  storage: null,
  languages: ['en-US'],
  document,
};
const SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

function claims(role: 'simtj-admin' | 'simtj-player' | null) {
  return { userSub: SUB, role, origin: 'managedLogin' as const, accessExp: 2_000_000_000 };
}

function setup(): { writer: SessionWriter } {
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  return { writer };
}

function renderAt(
  path: string,
  ui: ReactElement,
  storage?: Pick<Storage, 'setItem'>,
): ReturnType<typeof render> {
  return render(
    <I18nProvider environment={ENGLISH}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/sign-in" element={<p data-testid="sign-in" />} />
          <Route
            path="*"
            element={
              <RouteGuard
                permission="project.members.manage"
                notFound={<p data-testid="not-found" />}
                noRole={<p data-testid="no-role" />}
                {...(storage ? { storage } : {})}
              >
                {ui}
              </RouteGuard>
            }
          />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

afterEach(() => {
  installSessionReader(null);
  vi.restoreAllMocks();
});

describe('RouteGuard', () => {
  it('renders a loading state and no outlet while the session resolves (3.4)', () => {
    setup(); // a new store starts as `resolving`
    renderAt('/projects/prj-a/members', <p data-testid="child" />);
    expect(screen.queryByTestId('child')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('stores the deep link and redirects an unauthenticated visitor to /sign-in (3.2)', async () => {
    const { writer } = setup();
    writer.setClaims(null);
    const setItem = vi.fn();
    renderAt('/projects/prj-a/editor?tab=1', <p data-testid="child" />, { setItem });
    await waitFor(() => {
      expect(screen.getByTestId('sign-in')).toBeTruthy();
    });
    expect(setItem).toHaveBeenCalledWith(RETURN_TO_KEY, '/projects/prj-a/editor?tab=1');
    expect(screen.queryByTestId('child')).toBeNull();
  });

  it('keeps public routes reachable signed out (3.1)', () => {
    const { writer } = setup();
    writer.setClaims(null);
    render(
      <MemoryRouter initialEntries={['/signed-out']}>
        <RouteGuard permission="project.view" notFound={null} noRole={null}>
          <p data-testid="public" />
        </RouteGuard>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('public')).toBeTruthy();
  });

  it('renders the not-found element for a player on /members with zero fetch calls (18.2)', () => {
    const { writer } = setup();
    writer.setClaims(claims('simtj-player'));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderAt('/projects/prj-a/members', <p data-testid="child" />);
    expect(screen.getByTestId('not-found')).toBeTruthy();
    expect(screen.queryByTestId('child')).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });

  it('swaps content when a refresh changes the role (17.19)', () => {
    const { writer } = setup();
    writer.setClaims(claims('simtj-admin'));
    renderAt('/projects/prj-a/members', <p data-testid="child" />);
    expect(screen.getByTestId('child')).toBeTruthy();
    act(() => {
      writer.setClaims(claims('simtj-player'));
    });
    expect(screen.queryByTestId('child')).toBeNull();
    expect(screen.getByTestId('not-found')).toBeTruthy();
    act(() => {
      writer.setClaims(claims(null));
    });
    expect(screen.getByTestId('no-role')).toBeTruthy();
  });
});

describe('ProjectContextProvider', () => {
  function clientWith(responder: Parameters<typeof createFakeFetch>[0]) {
    const fake = createFakeFetch(responder);
    const client = createApiClient({
      config: { apiBaseUrl: TEST_API_BASE_URL },
      auth: { getAccessToken: () => Promise.resolve('token'), endSession: () => undefined },
      session: () => ({ role: 'simtj-admin', claims: { userSub: SUB } }),
      fetchFn: fake.fetchFn,
      sleep: () => Promise.resolve(),
      random: () => 0,
      logger: createRecordingLogger(),
    });
    return { client, fake };
  }

  it('shows the 7.4 text and no child on a 404', async () => {
    const { writer } = setup();
    const add = vi.spyOn(writer, 'addVisibleProjects');
    const { client } = clientWith(() =>
      jsonResponse(404, { code: 'NOT_FOUND', correlationId: SUB, retryable: false }),
    );
    render(
      <I18nProvider environment={ENGLISH}>
        <ApiClientProvider client={client}>
          <ProjectContextProvider projectId="prj-a" session={writer}>
            <p data-testid="child" />
          </ProjectContextProvider>
        </ApiClientProvider>
      </I18nProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('Project not found or not available to you.')).toBeTruthy();
    });
    expect(screen.queryByTestId('child')).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it('publishes project.active on a deep link and clears it on leave (7.3, 17.5)', async () => {
    const { writer } = setup();
    const bus = { setProjectActive: vi.fn() };
    const { client } = clientWith(() => jsonResponse(200, projectFixture('prj-a', 'Zona Rio')));
    const view = render(
      <I18nProvider environment={ENGLISH}>
        <ApiClientProvider client={client}>
          <ProjectContextProvider projectId="prj-a" session={writer} bus={bus}>
            <p data-testid="child" />
          </ProjectContextProvider>
        </ApiClientProvider>
      </I18nProvider>,
    );
    await screen.findByTestId('child');
    expect(bus.setProjectActive).toHaveBeenLastCalledWith({ projectId: 'prj-a' });
    view.unmount();
    expect(bus.setProjectActive).toHaveBeenLastCalledWith(null);
  });

  it('does not publish project.active for an unavailable project', async () => {
    const { writer } = setup();
    const bus = { setProjectActive: vi.fn() };
    const { client } = clientWith(() =>
      jsonResponse(404, { code: 'NOT_FOUND', correlationId: SUB, retryable: false }),
    );
    render(
      <I18nProvider environment={ENGLISH}>
        <ApiClientProvider client={client}>
          <ProjectContextProvider projectId="prj-a" session={writer} bus={bus}>
            <p data-testid="child" />
          </ProjectContextProvider>
        </ApiClientProvider>
      </I18nProvider>,
    );
    await screen.findByText('Project not found or not available to you.');
    expect(bus.setProjectActive).not.toHaveBeenCalledWith({ projectId: 'prj-a' });
  });
});
