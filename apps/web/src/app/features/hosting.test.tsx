// Unit tests for feature hosting and the Realtime_Host (task 16.5).
// Requirements: 4.6, 12.1, 12.2, 12.3, 20.1, 20.8, 20.9, 20.10, 20.12
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createRecordingLogger } from '../../shared/logging/testing';
import {
  createRealtimeHost,
  type RealtimeControllerDeps,
  type RealtimeControllerFactory,
  type RealtimeHost,
} from '../../shared/realtime-host/realtime-host';
import { LayoutShell } from '../layout/LayoutShell';
import { AppRoutes } from '../routes';
import { createRouter, errorResponse, page, projectFixture, renderScreen } from '../testing';
import { FeatureBoundary } from './FeatureBoundary';
import { pickRealtimeController } from './pick-realtime-controller';
import { retryableLazy, type RetryableLazy } from './retryable-lazy';

// The registry holds `import('../../features/<name>')` literals; the feature entries are not in
// this task's tree yet, so the registry is replaced by fixture components.
vi.mock('./registry', async () => {
  const actual = await vi.importActual<typeof import('./retryable-lazy')>('./retryable-lazy');
  const entry = (testId: string) =>
    actual.retryableLazy(() =>
      Promise.resolve({ default: () => <p data-testid={testId}>{testId}</p> }),
    );
  return {
    FEATURES: {
      editor: entry('feature-editor'),
      playback: entry('feature-playback'),
      realtime: entry('feature-realtime'),
      comparison: entry('feature-comparison'),
    },
    loadRealtimeController: () => Promise.reject(new Error('not used in these tests')),
    loadLiveParts: () => Promise.reject(new Error('not used in these tests')),
  };
});

const PROJECT = 'prj-p1';
const RUN = 'run-r1';
const responder = createRouter({
  'GET /projects/:projectId': (ctx) =>
    ctx.params['projectId'] === PROJECT
      ? new Response(JSON.stringify(projectFixture(PROJECT, 'Demo')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      : errorResponse('NOT_FOUND'),
  'GET /projects': () => page([projectFixture(PROJECT, 'Demo')]),
});

function silenceReactErrors(): void {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
}

afterEach(() => {
  vi.restoreAllMocks();
});

function shellWith(entry: RetryableLazy): ReactElement {
  return (
    <LayoutShell routeId="editor" fallbackMode="off" onSignOut={() => undefined}>
      <FeatureBoundary feature="editor" entry={entry} projectId={PROJECT} />
    </LayoutShell>
  );
}

describe('Feature_Boundary', () => {
  it('shows "This view failed to load." and Retry loads the module after reset (4.6)', async () => {
    silenceReactErrors();
    let attempts = 0;
    const entry = retryableLazy(() => {
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
        : Promise.resolve({ default: () => <p data-testid="loaded">loaded</p> });
    });
    renderScreen(shellWith(entry), {
      responder,
      role: 'simtj-admin',
      path: `/projects/${PROJECT}/editor`,
    });

    expect(await screen.findByText('This view failed to load.')).toBeTruthy();
    // The header and the Label_Bar stay mounted (4.6).
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Data labels' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('loaded')).toBeTruthy();
    expect(attempts).toBe(2);
    expect(screen.queryByText('This view failed to load.')).toBeNull();
    expect(screen.getByRole('banner')).toBeTruthy();
  });

  it('shows "This view failed." with no success indicator for a throwing feature (12.2, 12.3)', async () => {
    silenceReactErrors();
    const entry = retryableLazy(() =>
      Promise.resolve({
        default: () => {
          throw new Error('secret /home/dev/file.ts');
        },
      }),
    );
    const screenResult = renderScreen(shellWith(entry), {
      responder,
      role: 'simtj-admin',
      path: `/projects/${PROJECT}/editor`,
    });
    expect(await screen.findByText('This view failed.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload view' })).toBeTruthy();
    expect(screen.getByText(/^Reference: /)).toBeTruthy();
    // The Live_Region stays mounted but empty; nothing announces success.
    expect(screen.queryAllByRole('status').filter((el) => el.textContent !== '')).toHaveLength(0);
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(screen.getByRole('banner')).toBeTruthy();

    const logged = screenResult.logger.entries.find((e) => e.event === 'feature.error');
    expect(logged).toMatchObject({
      feature: 'editor',
      failureCategory: 'RENDER_ERROR',
      errorName: 'Error',
    });
    expect(JSON.stringify(logged)).not.toContain('secret');
  });
});

function fakeHost(): RealtimeHost & { sync: Mock; dispose: Mock } {
  return { sync: vi.fn(() => Promise.resolve()), dispose: vi.fn(), current: () => null };
}

describe('RealtimeHostMount', () => {
  it('is mounted once in the Layout_Shell and survives five route changes (20.1)', async () => {
    const host = fakeHost();
    function Walker(): ReactElement {
      const navigate = useNavigate();
      return (
        <button
          type="button"
          onClick={() => {
            void navigate('/projects');
            void navigate(`/projects/${PROJECT}/runs/${RUN}/live`);
            void navigate(`/projects/${PROJECT}/playback?runId=${RUN}`);
            void navigate(`/projects/${PROJECT}/editor`);
            void navigate(`/projects/${PROJECT}/runs/${RUN}/live`);
          }}
        >
          walk
        </button>
      );
    }
    renderScreen(
      <LayoutShell routeId="projects" fallbackMode="off" onSignOut={() => undefined}>
        <Walker />
      </LayoutShell>,
      { responder, role: 'simtj-admin', path: '/projects', realtimeHost: host },
    );
    await waitFor(() => {
      expect(host.sync).toHaveBeenCalled();
    });
    await userEvent.click(screen.getByRole('button', { name: 'walk' }));
    await waitFor(() => {
      expect(host.sync).toHaveBeenLastCalledWith(expect.objectContaining({ runId: RUN }));
    });
    expect(host.dispose).not.toHaveBeenCalled();
  });
});

describe('feature routes and the Realtime_Host', () => {
  it('renders the realtime route for a simtj-player and starts no controller (20.10)', async () => {
    const load = vi.fn(() =>
      Promise.resolve((() => ({ start: vi.fn(), stop: vi.fn() })) as RealtimeControllerFactory),
    );
    const logger = createRecordingLogger();
    const host = createRealtimeHost({
      load,
      services: {
        bus: {} as RealtimeControllerDeps['bus'],
        api: {} as RealtimeControllerDeps['api'],
        getAccessToken: () => Promise.resolve('t'),
        logger,
        config: {} as RealtimeControllerDeps['config'],
      },
      logger,
      newCorrelationId: () => '00000000-0000-4000-8000-000000000001',
    });
    renderScreen(<AppRoutes fallbackMode="off" onSignOut={() => undefined} />, {
      responder,
      role: 'simtj-player',
      path: `/projects/${PROJECT}/runs/${RUN}/live`,
      realtimeHost: host,
    });
    expect(await screen.findByTestId('feature-realtime')).toBeTruthy();
    await act(async () => {
      await host.sync(null);
    });
    expect(load).not.toHaveBeenCalled();
    expect(host.current()).toBeNull();
  });

  it('logs REALTIME_HOST_START_FAILED and keeps the route content when createRealtimeController is missing (20.9)', async () => {
    const logger = createRecordingLogger();
    const host = createRealtimeHost({
      load: () => Promise.resolve().then(() => pickRealtimeController({})),
      services: {
        bus: {} as RealtimeControllerDeps['bus'],
        api: {} as RealtimeControllerDeps['api'],
        getAccessToken: () => Promise.resolve('t'),
        logger,
        config: {} as RealtimeControllerDeps['config'],
      },
      logger,
      newCorrelationId: () => '00000000-0000-4000-8000-000000000002',
    });
    renderScreen(<AppRoutes fallbackMode="off" onSignOut={() => undefined} />, {
      responder,
      role: 'simtj-admin',
      path: `/projects/${PROJECT}/runs/${RUN}/live`,
      realtimeHost: host,
    });
    expect(await screen.findByTestId('feature-realtime')).toBeTruthy();
    await waitFor(() => {
      expect(
        logger.entries.some((e) => e['failureCategory'] === 'REALTIME_HOST_START_FAILED'),
      ).toBe(true);
    });
    expect(logger.entries.find((e) => e.event === 'realtime.host')).toMatchObject({ runId: RUN });
    expect(screen.getByTestId('feature-realtime')).toBeTruthy();
    expect(host.current()).toBeNull();
  });

  it('starts a stubbed controller once with a target equal to its deps (20.12)', async () => {
    const seen: { deps: RealtimeControllerDeps; target: unknown }[] = [];
    const start = vi.fn();
    const factory: RealtimeControllerFactory = (deps) => ({
      start: (target) => {
        seen.push({ deps, target });
        start(target);
      },
      stop: vi.fn(),
    });
    const logger = createRecordingLogger();
    const host = createRealtimeHost({
      load: () => Promise.resolve(factory),
      services: {
        bus: {} as RealtimeControllerDeps['bus'],
        api: {} as RealtimeControllerDeps['api'],
        getAccessToken: () => Promise.resolve('t'),
        logger,
        config: {} as RealtimeControllerDeps['config'],
      },
      logger,
      newCorrelationId: () => '00000000-0000-4000-8000-000000000003',
    });
    renderScreen(<AppRoutes fallbackMode="off" onSignOut={() => undefined} />, {
      responder,
      role: 'simtj-admin',
      path: `/projects/${PROJECT}/runs/${RUN}/live`,
      realtimeHost: host,
    });
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1);
    });
    expect(seen[0]?.target).toEqual({ projectId: PROJECT, runId: RUN });
    expect(seen[0]?.target).toEqual({
      projectId: seen[0]?.deps.projectId,
      runId: seen[0]?.deps.runId,
    });
  });

  it('does not dispose the host when the Layout_Shell unmounts, so a remounted shell still syncs', async () => {
    const host = fakeHost();
    const first = renderScreen(
      <LayoutShell routeId="projects" fallbackMode="off" onSignOut={() => undefined}>
        <p>first</p>
      </LayoutShell>,
      { responder, role: 'simtj-admin', path: '/projects', realtimeHost: host },
    );
    await waitFor(() => {
      expect(host.sync).toHaveBeenCalledTimes(1);
    });
    first.unmount();
    expect(host.dispose).not.toHaveBeenCalled();
    renderScreen(
      <LayoutShell routeId="notFound" fallbackMode="off" onSignOut={() => undefined}>
        <p>second</p>
      </LayoutShell>,
      { responder, role: 'simtj-admin', path: '/nowhere', realtimeHost: host },
    );
    await waitFor(() => {
      expect(host.sync).toHaveBeenCalledTimes(2);
    });
  });
});
