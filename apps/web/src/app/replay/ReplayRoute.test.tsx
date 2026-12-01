// Tests for the replay page composition (task 33.2; X-12, requirements 16.3, 19.1 to 19.4, 19.8).
// The playback and editor exports are labeled stand-ins: the real ones have their own tests in
// their features, and the composed page against the real `SumoNetworkView` is task 33.3 (e2e).
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import enUS from '../../shared/i18n/en-US.json';
import esMX from '../../shared/i18n/es-MX.json';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import type { ReplayParts, ViewModeSwitchProps } from '../features/replay-parts';
import { createRouter, page, projectFixture, renderScreen } from '../testing';
import { ReplayRoute, parseViewMode } from './ReplayRoute';

const mocks = vi.hoisted(() => ({
  loadParts: vi.fn(),
  netProps: vi.fn(),
  switchProps: vi.fn(),
  providerMounts: vi.fn(),
  session: { status: 'ready', replayable: true },
}));
vi.mock('../features/registry', () => ({ loadReplayParts: mocks.loadParts }));

const PROJECT = 'prj-zona';
const RUN = 'run-replay1';
const ROUTE = '/projects/:projectId/playback';
const at = (query: string): string => `/projects/${PROJECT}/playback${query}`;

const run = (status: string) => ({
  schemaVersion: '1.0.0',
  runId: RUN,
  projectId: PROJECT,
  scenarioId: 'scn-zonario',
  scenarioVersionId: 'v000002',
  networkRevisionId: 'net-osm001',
  demandRevisionId: 'demand-001',
  seed: 42,
  durationSeconds: 900,
  status,
  idempotencyKey: 'idem-0123456789abcdef',
  correlationId: '11111111-2222-3333-4444-555555555555',
  createdBy: '11111111-2222-3333-4444-555555555555',
  createdAt: '2026-10-30T20:00:00Z',
  updatedAt: '2026-10-30T20:04:00Z',
  ...(status === 'SUCCEEDED'
    ? {
        resultManifestS3Key: 'projects/x/manifest.json',
        runFingerprint: `sha256:${'a'.repeat(64)}`,
      }
    : {}),
});
const scenario = {
  schemaVersion: '1.0.0',
  scenarioId: 'scn-zonario',
  projectId: PROJECT,
  areaId: 'area-zona-rio',
  networkRevisionId: 'net-osm001',
  name: 'Zona Río baseline',
  headVersionId: 'v000003',
  createdBy: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
  createdAt: '2026-10-31T12:00:00Z',
};

function parts(): ReplayParts {
  const Stub = (id: string) =>
    function StubPart() {
      return <div data-testid={id} />;
    };
  return {
    ReplaySessionProvider: ({ children }: { children: ReactNode }) => {
      useEffect(() => {
        mocks.providerMounts();
      }, []);
      return <div data-testid="session">{children}</div>;
    },
    useReplaySession: () => mocks.session as ReturnType<ReplayParts['useReplaySession']>,
    PlaybackView3D: Stub('view-3d'),
    Replay2DLayer: Stub('layer-2d'),
    ReplayControls: Stub('controls'),
    ReplayLegend: Stub('legend'),
    ReplayDisclosure: Stub('disclosure'),
    ReplayStatusChip: Stub('status-chip'),
    ViewModeSwitch: (p: ViewModeSwitchProps) => {
      mocks.switchProps(p);
      return (
        <div data-testid="switch">
          <button
            type="button"
            onClick={() => {
              p.onChange(p.mode === '2d' ? '3d' : '2d');
            }}
          >
            toggle
          </button>
        </div>
      );
    },
    SumoNetworkView: (props) => {
      mocks.netProps(props);
      return (
        <div role="img" aria-label="network" data-testid="map">
          {props.children}
        </div>
      );
    },
  };
}

function show(query: string, status = 'SUCCEEDED') {
  return renderScreen(<ReplayRoute />, {
    path: at(query),
    routePath: ROUTE,
    responder: createRouter({
      'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT, 'Zona')),
      'GET /runs/:runId': () => jsonResponse(200, run(status)),
      'GET /projects/:projectId/scenarios/:scenarioId': () => jsonResponse(200, scenario),
      'GET /projects/:projectId/scenarios': () => page([scenario]),
      'GET /scenarios/:scenarioId/runs': () =>
        page([
          { ...run('SUCCEEDED'), runId: 'run-a-done', createdAt: '2026-10-30T20:00:00Z' },
          { ...run('RUNNING'), runId: 'run-b-live', createdAt: '2026-10-30T21:00:00Z' },
          {
            ...run('FAILED'),
            runId: 'run-c-bad',
            createdAt: '2026-10-30T22:00:00Z',
            failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'SUMO stopped.' },
          },
        ]),
    }),
  });
}
const lastSwitch = (): ViewModeSwitchProps =>
  mocks.switchProps.mock.calls.at(-1)?.[0] as ViewModeSwitchProps;

beforeEach(() => {
  mocks.session.status = 'ready';
  mocks.session.replayable = true;
  mocks.loadParts.mockResolvedValue(parts());
});
afterEach(() => {
  vi.clearAllMocks();
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

describe('parseViewMode', () => {
  it.each([
    [null, '3d'],
    ['3d', '3d'],
    ['2d', '2d'],
    ['4d', '3d'],
    ['', '3d'],
  ])('reads %s as %s', (value, expected) => {
    expect(parseViewMode(value)).toBe(expected);
  });
});

describe('ReplayRoute', () => {
  it('shows the 3D view by default, without a map or the 2D parts', async () => {
    show(`?runId=${RUN}`);
    expect(await screen.findByTestId('view-3d')).toBeTruthy();
    expect(screen.queryByTestId('map')).toBeNull();
    expect(screen.queryByTestId('layer-2d')).toBeNull();
    expect(screen.queryByTestId('status-chip')).toBeNull();
    expect(lastSwitch().mode).toBe('3d');
  });

  it('shows the 2D view for ?view=2d, resolving area and revision like the live page', async () => {
    show(`?runId=${RUN}&view=2d`);
    expect(await screen.findByTestId('map')).toBeTruthy();
    expect(screen.queryByTestId('view-3d')).toBeNull();
    expect(mocks.netProps.mock.calls.at(-1)?.[0]).toMatchObject({
      projectId: PROJECT,
      areaId: 'area-zona-rio',
      networkRevisionId: 'net-osm001',
    });
    expect(lastSwitch()).toMatchObject({ mode: '2d', replayable: true, disabledReason: 'none' });
  });

  it('puts the layer inside the map and controls, legend, disclosure and switch outside it', async () => {
    show(`?runId=${RUN}&view=2d`);
    const map = await screen.findByTestId('map');
    expect(map.getAttribute('role')).toBe('img');
    expect(within(map).getByTestId('layer-2d')).toBeTruthy();
    for (const id of ['controls', 'legend', 'disclosure', 'status-chip', 'switch']) {
      const el = screen.getByTestId(id);
      expect(map.contains(el), id).toBe(false);
      expect(screen.getByTestId('session').contains(el), `${id} in session`).toBe(true);
    }
    expect(screen.getByTestId('session').contains(map)).toBe(true);
  });

  it('keeps 3D and disables 2D with the reason for a run that has not succeeded', async () => {
    show(`?runId=${RUN}&view=2d`, 'RUNNING');
    expect(await screen.findByTestId('view-3d')).toBeTruthy();
    expect(screen.queryByTestId('map')).toBeNull();
    await waitFor(() => {
      expect(lastSwitch()).toMatchObject({ mode: '3d', disabledReason: 'notSucceeded' });
    });
  });

  it('lists running and succeeded runs, not an empty scene, when there is no run', async () => {
    show('?view=2d');
    const picker = await screen.findByTestId('replay-run-picker');
    expect(lastSwitch()).toMatchObject({ mode: '3d', disabledReason: 'notSucceeded' });
    expect(screen.queryByTestId('view-3d')).toBeNull();
    expect(screen.queryByTestId('map')).toBeNull();
    const rows = await within(picker).findAllByTestId('run-row');
    // The failed run of the fixture is not offered; running and succeeded ones are.
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['RUNNING', 'SUCCEEDED']);
    expect(
      within(rows[0] as HTMLElement)
        .getByRole('link', { name: /Watch live/ })
        .getAttribute('href'),
    ).toBe(`/projects/${PROJECT}/runs/run-b-live/live`);
    expect(
      within(rows[1] as HTMLElement)
        .getByRole('link', { name: /Replay 3D/ })
        .getAttribute('href'),
    ).toBe(`/projects/${PROJECT}/playback?runId=run-a-done&view=3d`);
    expect(within(picker).getByRole('link', { name: 'View all runs' }).getAttribute('href')).toBe(
      `/projects/${PROJECT}/runs`,
    );
  });
  it('links a loaded run back to its progress screen and to all runs', async () => {
    show(`?runId=${RUN}`);
    await screen.findByTestId('view-3d');
    expect(screen.getByRole('link', { name: 'Run progress' }).getAttribute('href')).toBe(
      `/projects/${PROJECT}/runs/${RUN}/live`,
    );
    expect(screen.getByRole('link', { name: 'All runs' }).getAttribute('href')).toBe(
      `/projects/${PROJECT}/runs`,
    );
  });
  it('writes ?view= on a switch and keeps the same session mounted', async () => {
    const screenUnderTest = show(`?runId=${RUN}`);
    await screen.findByTestId('view-3d');
    await waitFor(() => {
      expect(lastSwitch().disabledReason).toBe('none');
    });
    const calls = screenUnderTest.requests('GET', '/runs').length;
    act(() => {
      fireEvent.click(screen.getByText('toggle'));
    });
    expect(await screen.findByTestId('map')).toBeTruthy();
    expect(screenUnderTest.location()).toContain('view=2d');
    expect(screenUnderTest.location()).toContain(`runId=${RUN}`);
    act(() => {
      fireEvent.click(screen.getByText('toggle'));
    });
    expect(await screen.findByTestId('view-3d')).toBeTruthy();
    expect(screenUnderTest.location()).toContain('view=3d');
    expect(mocks.providerMounts).toHaveBeenCalledTimes(1);
    // The run is read once for the page, not once per switch.
    expect(screenUnderTest.requests('GET', '/runs')).toHaveLength(calls);
  });

  it('shows the unavailable state when the parts cannot load', async () => {
    mocks.loadParts.mockRejectedValue(new Error('missing'));
    show(`?runId=${RUN}&view=2d`);
    expect(await screen.findByText('The live map could not be loaded.')).toBeTruthy();
  });
});

const REPLAY_KEYS = [
  'repeat',
  'repeatOn',
  'repeatOff',
  'viewMode',
  'view2d',
  'view3d',
  'viewAnnounce2d',
  'viewAnnounce3d',
  'replay2dUnavailable',
  'replay2dDisclosure',
  'legend.title',
  'legend.car',
  'legend.truck',
  'legend.bus',
  'legend.generic',
  'legend.count',
] as const;

describe('Replay 2D catalog keys', () => {
  it.each([
    ['en-US', enUS.playback as Record<string, string>],
    ['es-MX', esMX.playback as Record<string, string>],
  ])('%s holds every playback.* key', (_locale, playback) => {
    for (const key of REPLAY_KEYS) expect(typeof playback[key], key).toBe('string');
  });
  it('uses the approved wording', () => {
    const en = enUS.playback as Record<string, string>;
    const es = esMX.playback as Record<string, string>;
    expect(en['replay2dDisclosure']).toBe(
      'Simulated vehicles over synthetic demand, not observed traffic.',
    );
    expect(es['replay2dDisclosure']).toBe(
      'Vehículos simulados con demanda sintética, no tráfico observado.',
    );
    expect(en['legend.count']).toBe('{count} vehicles');
    expect(es['legend.count']).toBe('{count} vehículos');
    expect(es['legend.bus']).toBe('Autobús');
  });
});
