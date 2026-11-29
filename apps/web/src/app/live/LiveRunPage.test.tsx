// Tests for the live run page: badge states, the waiting state, the resolve error and the replay
// link. The two feature exports and the realtime panel are replaced by labeled stand-ins; the
// real ones have their own tests in their features.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import { jsonResponse } from '../../shared/api/testing';
import type {
  LivePointsFeatureCollection,
  LiveParts,
  LiveVehiclePointsResult,
  SumoNetworkViewProps,
} from '../features/live-parts';
import { createRouter, errorResponse, projectFixture, renderScreen } from '../testing';
import { LiveRunPage } from './LiveRunPage';
import { SUMMARY_INTERVAL_MS, formatSimSeconds } from './live-badge-model';

const mocks = vi.hoisted(() => ({
  hook: vi.fn(),
  viewProps: vi.fn(),
  loadParts: vi.fn(),
}));

vi.mock('../features/registry', async () => {
  const lazy = await vi.importActual<typeof import('../features/retryable-lazy')>(
    '../features/retryable-lazy',
  );
  // Stand-in for the realtime route component; the real one renders the Run_Status_Panel, which
  // owns the "Open replay" link.
  const Panel = ({ projectId, runId }: { projectId: string; runId?: string }) => (
    <div data-testid="realtime-panel">
      <Link to={`/projects/${projectId}/playback?runId=${runId ?? ''}`}>Open replay</Link>
    </div>
  );
  const entry = () => lazy.retryableLazy(() => Promise.resolve({ default: Panel }));
  return {
    FEATURES: {
      editor: entry(),
      playback: entry(),
      realtime: entry(),
      comparison: entry(),
    },
    loadRealtimeController: () => Promise.reject(new Error('unused')),
    loadLiveParts: mocks.loadParts,
  };
});

const PROJECT = 'prj-zona';
const RUN = 'run-live01';
const PATH = `/projects/${PROJECT}/runs/${RUN}/live`;
const ROUTE = '/projects/:projectId/runs/:runId/live';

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
  ...(status === 'FAILED'
    ? {
        failure: {
          category: 'SUMO_ERROR',
          code: 'DEMAND_TOOL_FAILED',
          message: 'SUMO exited with an error.',
        },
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

const POINTS: LivePointsFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'veh1',
      geometry: { type: 'Point', coordinates: [-117.01, 32.53] },
      properties: {
        vehicleId: 'veh1',
        speedMps: 5,
        headingDeg: 90,
        vehicleType: 'bus',
        prevLon: -117.011,
        prevLat: 32.529,
        prevHeadingDeg: 85,
      },
    },
  ],
};

const telemetry = (o: Partial<LiveVehiclePointsResult> = {}): LiveVehiclePointsResult => ({
  points: { type: 'FeatureCollection', features: [] },
  vehicleCount: 0,
  lastSampleSimTime: null,
  isLive: false,
  sampleReceivedAtMs: null,
  sampleIntervalMs: null,
  ...o,
});

function parts(): LiveParts {
  return {
    useLiveVehiclePoints: mocks.hook as LiveParts['useLiveVehiclePoints'],
    SumoNetworkView: (props: SumoNetworkViewProps) => {
      mocks.viewProps(props);
      return <div data-testid="network-view" />;
    },
  };
}

function show(runStatus = 'RUNNING', table: Parameters<typeof createRouter>[0] = {}) {
  return renderScreen(<LiveRunPage />, {
    path: PATH,
    routePath: ROUTE,
    responder: createRouter({
      'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT, 'Zona')),
      'GET /runs/:runId': () => jsonResponse(200, run(runStatus)),
      'GET /projects/:projectId/scenarios/:scenarioId': () => jsonResponse(200, scenario),
      ...table,
    }),
  });
}

beforeEach(() => {
  mocks.loadParts.mockResolvedValue(parts());
  mocks.hook.mockReturnValue(telemetry());
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

describe('LiveRunPage', () => {
  it('resolves the area and revision, renders the network and shows the live badge', async () => {
    const live = telemetry({
      isLive: true,
      vehicleCount: 12,
      lastSampleSimTime: 3725,
      points: POINTS,
    });
    mocks.hook.mockReturnValue(live);
    show('RUNNING');
    expect(await screen.findByTestId('network-view')).toBeTruthy();
    expect(screen.getByTestId('live-badge').textContent).toBe('LIVE · Simulated');
    expect(screen.getByTestId('live-badge').getAttribute('aria-live')).toBe('polite');
    expect(screen.getByTestId('live-vehicles').textContent).toBe('12 vehicles');
    expect(screen.getByTestId('live-sim-time').textContent).toContain('01:02:05');
    expect(screen.getByTestId('live-synthetic-note').textContent).toMatch(/synthetic/i);
    const props = mocks.viewProps.mock.calls.at(-1)?.[0] as SumoNetworkViewProps;
    expect(props).toMatchObject({
      projectId: PROJECT,
      areaId: 'area-zona-rio',
      networkRevisionId: 'net-osm001',
    });
    expect(props.livePoints?.features).toHaveLength(1);
  });

  it('passes liveTiming and typed features through to the network view', async () => {
    mocks.hook.mockReturnValue(
      telemetry({
        isLive: true,
        vehicleCount: 1,
        lastSampleSimTime: 10,
        points: POINTS,
        sampleReceivedAtMs: 5000,
        sampleIntervalMs: 1000,
      }),
    );
    show('RUNNING');
    await screen.findByTestId('network-view');
    const props = mocks.viewProps.mock.calls.at(-1)?.[0] as SumoNetworkViewProps;
    expect(props.liveTiming).toEqual({ sampleReceivedAtMs: 5000, sampleIntervalMs: 1000 });
    expect(props.livePoints?.features[0]?.properties).toMatchObject({
      vehicleType: 'bus',
      prevLon: -117.011,
    });
  });
  it('omits liveTiming until both timing values exist', async () => {
    mocks.hook.mockReturnValue(
      telemetry({ lastSampleSimTime: 10, vehicleCount: 1, sampleReceivedAtMs: 5000 }),
    );
    show('RUNNING');
    await screen.findByTestId('network-view');
    const props = mocks.viewProps.mock.calls.at(-1)?.[0] as SumoNetworkViewProps;
    expect(props.liveTiming).toBeUndefined();
  });
  it('shows a vehicle count above the former 200 cap', async () => {
    mocks.hook.mockReturnValue(
      telemetry({ isLive: true, vehicleCount: 1234, lastSampleSimTime: 10 }),
    );
    show('RUNNING');
    await screen.findByTestId('network-view');
    expect(screen.getByTestId('live-vehicles').textContent).toBe('1234 vehicles');
  });
  it('shows the waiting state and still renders the network when there is no telemetry', async () => {
    show('RUNNING');
    expect(await screen.findByTestId('network-view')).toBeTruthy();
    expect(screen.getByTestId('live-waiting').textContent).toBe('Waiting for telemetry…');
    expect(screen.queryByTestId('live-vehicles')).toBeNull();
    expect(screen.getByTestId('live-badge').textContent).toBe('Not connected live');
  });

  it.each([
    ['SUCCEEDED', 'ended', 'Simulation finished'],
    ['FAILED', 'failed', 'Simulation failed'],
    ['CANCELLED', 'cancelled', 'Simulation cancelled'],
  ])('shows %s as "%s" when the run is not live', async (status, kind, text) => {
    mocks.hook.mockReturnValue(telemetry({ vehicleCount: 3, lastSampleSimTime: 60 }));
    show(status);
    await screen.findByTestId('network-view');
    const badge = screen.getByTestId('live-badge');
    expect(badge.textContent).toBe(text);
    expect(badge.getAttribute('data-kind')).toBe(kind);
  });

  it('shows the Spanish badge text', async () => {
    mocks.hook.mockReturnValue(telemetry({ isLive: true, vehicleCount: 1, lastSampleSimTime: 1 }));
    renderScreen(<LiveRunPage />, {
      path: PATH,
      routePath: ROUTE,
      locale: 'es-MX',
      responder: createRouter({
        'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT, 'Zona')),
        'GET /runs/:runId': () => jsonResponse(200, run('RUNNING')),
        'GET /projects/:projectId/scenarios/:scenarioId': () => jsonResponse(200, scenario),
      }),
    });
    await screen.findByTestId('network-view');
    expect(screen.getByTestId('live-badge').textContent).toBe('EN VIVO · Simulado');
  });

  it('keeps the replay link from the side panel', async () => {
    show('SUCCEEDED');
    await screen.findByTestId('network-view');
    const link = await screen.findByRole('link', { name: 'Open replay' });
    expect(link.getAttribute('href')).toBe(`/projects/${PROJECT}/playback?runId=${RUN}`);
  });

  it.each(['RUNNING', 'FAILED'])('links back to all runs while the run is %s', async (status) => {
    show(status);
    const link = await screen.findByRole('link', { name: 'All runs' });
    expect(link.getAttribute('href')).toBe(`/projects/${PROJECT}/runs`);
  });
  it('shows a loading state, then a clear error with a reference when the run cannot be read', async () => {
    show('RUNNING', { 'GET /runs/:runId': () => errorResponse('NOT_FOUND') });
    expect(screen.getByText('Loading the run…')).toBeTruthy();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f');
    expect(screen.queryByTestId('network-view')).toBeNull();
    expect(screen.queryByTestId('live-badge')).toBeNull();
  });

  it('shows an error when the scenario cannot be read', async () => {
    show('RUNNING', {
      'GET /projects/:projectId/scenarios/:scenarioId': () => errorResponse('NOT_FOUND'),
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByTestId('network-view')).toBeNull();
  });

  it('shows an error when the live map code cannot be loaded', async () => {
    mocks.loadParts.mockRejectedValue(new Error('missing'));
    show('RUNNING');
    expect(await screen.findByText('The live map could not be loaded.')).toBeTruthy();
  });

  it('announces a summary at most once per interval', async () => {
    // Freeze only `Date` while the page loads: the real timers keep React Testing Library's async
    // helpers working, and the throttle's first timestamp is a known instant instead of one that
    // drifts with how slow the runner is (`shouldAdvanceTime` let real time leak into the clock).
    vi.setSystemTime(new Date('2026-10-31T12:00:00Z'));
    let current = telemetry({ isLive: true, vehicleCount: 1, lastSampleSimTime: 10 });
    const listeners = new Set<() => void>();
    mocks.hook.mockImplementation(() =>
      useSyncExternalStore(
        (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => current,
      ),
    );
    show('RUNNING');
    await screen.findByTestId('network-view');
    const summary = () => screen.getByTestId('live-summary').textContent;
    expect(summary()).toBe('1 vehicles, simulated time 00:00:10');
    // `useSyncExternalStore` subscribes in a passive effect, which can still be pending when the
    // network view first appears. Notifying before then reaches nobody, so wait for the listener.
    await waitFor(() => {
      expect(listeners.size).toBe(1);
    });
    // From here every timer is fake; the clock keeps the frozen instant, so no real time leaks in.
    vi.useFakeTimers();
    current = telemetry({ isLive: true, vehicleCount: 2, lastSampleSimTime: 20 });
    act(() => {
      listeners.forEach((l) => {
        l();
      });
    });
    // The visible counter follows each sample; the spoken summary waits for the interval.
    expect(screen.getByTestId('live-vehicles').textContent).toBe('2 vehicles');
    expect(summary()).toBe('1 vehicles, simulated time 00:00:10');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(summary()).toBe('1 vehicles, simulated time 00:00:10');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUMMARY_INTERVAL_MS - 1_000 - 1);
    });
    expect(summary()).toBe('1 vehicles, simulated time 00:00:10');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(summary()).toBe('2 vehicles, simulated time 00:00:20');
  });
});

describe('formatSimSeconds', () => {
  it.each([
    [0, '00:00:00'],
    [59.9, '00:00:59'],
    [3725, '01:02:05'],
    [-5, '00:00:00'],
    [Number.NaN, '00:00:00'],
  ])('formats %s as %s', (input, expected) => {
    expect(formatSimSeconds(input)).toBe(expected);
  });
});
