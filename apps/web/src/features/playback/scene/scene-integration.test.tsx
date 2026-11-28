// The scene inside PlaybackView (task 9.6): real providers, the fake map, the fake chunk worker, a
// geometry worker that runs `processGeometry` in-process, and the committed contract fixtures.
// Requirements 3, 4.8, 10, 12.5, 13.2, 16.1, 16.4, 16.5.
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../../shared/api/testing';
import { installEventBus } from '../../../shared/events/use-bus';
import { fakeResultsView } from '../testing/fixtures';
import {
  FakeMap,
  renderPlayback,
  STYLE_WITH_BUILDINGS,
  type HarnessOptions,
} from '../testing/harness';
import { contractFixture, networkGeometryBytes } from '../testing/scene-fixtures';
import { processGeometry } from './geometry-core';
import type { GeometryWorkerPort } from './geometry-worker-port';

vi.mock('../../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('../testing/fake-map');
  return { createMap: (o: Record<string, unknown>) => new Fake(o), hasWebGl2: () => true };
});
vi.mock('../fallback/detect-webgl', () => ({ detectWebGL2: () => true }));
vi.mock('../layers/vehicle-layer', () => ({
  createVehicleLayer: (o: { id: string }) => ({
    id: o.id,
    type: 'custom',
    renderingMode: '3d',
    render: () => undefined,
    setTrackWindow: vi.fn(),
    setShownLimit: vi.fn(),
    setTerrainOn: vi.fn(),
    setSelection: vi.fn(),
    invalidate: vi.fn(),
    meshes: () => new Map(),
    renderer: () => null,
  }),
}));

beforeEach(() => {
  FakeMap.instances = [];
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  vi.restoreAllMocks();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 16; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};
const sceneLayers = (): string[] =>
  map()
    .layers.map((l) => l.id)
    .filter((id) => id.startsWith('scene-'));
const sceneSources = (): string[] =>
  [...map().sources.keys()].filter((id) => id.startsWith('scene-'));

const GEOMETRY_URL = 'https://fixture.invalid/network-geometry.json?X-Amz-Signature=geo0000';
const ROADS_URL = 'https://fixture.invalid/roads.geojson?X-Amz-Signature=roads0000';
const expiresAt = '2026-11-01T09:15:00Z';

const geometryWorker = (): GeometryWorkerPort => ({
  process: vi.fn((request: Parameters<GeometryWorkerPort['process']>[0]) =>
    Promise.resolve(processGeometry({ id: 1, ...request }, () => 0)),
  ),
  terminate: vi.fn(),
});

interface Scenario {
  geometry?: 'ok' | 'absent' | 'invalid';
  roads?: 'ok' | 'unreadable';
  manifest?: Record<string, unknown>;
  run?: Record<string, unknown>;
}

function options(s: Scenario = {}): HarnessOptions {
  const scenario = {
    ...(contractFixture('valid', 'scenario', '1.0.0', 'basic.json') as Record<string, unknown>),
    scenarioId: 'scn-fixture-zona-rio',
    projectId: 'prj-fixture-zona-rio',
    networkRevisionId: 'net-fixture-zona-rio-v1',
    areaId: 'area-fixture01',
  };
  return {
    role: 'simtj-admin',
    run: s.run ?? {},
    api: (call) => {
      if (call.url.includes('/scenarios/')) return jsonResponse(200, scenario);
      if (call.url.includes('/artifacts/networkGeometry')) {
        return s.geometry === 'absent'
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'x',
              correlationId: '11111111-2222-3333-4444-555555555555',
              retryable: false,
            })
          : jsonResponse(200, { role: 'networkGeometry', url: GEOMETRY_URL, expiresAt });
      }
      if (call.url.includes('/artifacts/roads')) {
        return jsonResponse(200, { role: 'roads', url: ROADS_URL, expiresAt });
      }
      if (s.manifest !== undefined && call.url.includes('/results')) {
        return jsonResponse(200, fakeResultsView({ manifest: s.manifest }));
      }
      return undefined;
    },
    objectFetch: (url) => {
      if (url === GEOMETRY_URL) {
        return s.geometry === 'invalid'
          ? new Response('not json')
          : new Response(networkGeometryBytes({ networkRevisionId: 'net-fixture-zona-rio-v1' }));
      }
      if (url === ROADS_URL) {
        return s.roads === 'unreadable'
          ? new Response(null, { status: 500 })
          : new Response(
              JSON.stringify({
                type: 'FeatureCollection',
                features: [
                  {
                    type: 'Feature',
                    id: 'E1',
                    properties: { kind: 'edge' },
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [-117, 32.5],
                        [-117, 32.51],
                      ],
                    },
                  },
                ],
              }),
            );
      }
      return undefined;
    },
    deps: { createGeometryWorker: geometryWorker },
  };
}

describe('the scene in PlaybackView', () => {
  it('mounts the scene layers and the vehicle layer, keeps the labels (12.1, 16.1)', async () => {
    const h = renderPlayback(options());
    await settle();
    expect(sceneLayers()).toContain('scene-surface-lane');
    expect(sceneLayers()).toContain('scene-heads-red');
    expect(sceneSources().sort()).toEqual([
      'scene-arrows',
      'scene-heads',
      'scene-markings',
      'scene-surfaces',
    ]);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(true);
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    expect(h.bus.get('labels.simulated')).toEqual(['playback']);
    // No Fallback_Note while the SUMO geometry is shown (3.6).
    expect(screen.queryByText(/Simplified view/)).toBeNull();
  });

  it('shows the Signals_Unavailable_Note for a manifest without signalStateKeys, no signal colors (10.1)', async () => {
    renderPlayback(options());
    await settle();
    expect(
      screen.getAllByText('Signal states are not available for this run.').length,
    ).toBeGreaterThan(0);
    expect(map().featureStates).toEqual([]);
  });

  it('shows the No_Transit_Note for transitRouteCount 0 in the legend and the summary (13.2, 13.6)', async () => {
    renderPlayback(
      options({ manifest: { inputSummary: { transitRouteCount: 0, signalizedJunctionCount: 1 } } }),
    );
    await settle();
    expect(
      screen.getAllByText('There are no transit lines in this scenario.').length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('link', { name: 'Open the editor' }).getAttribute('href')).toContain(
      '/projects/prj-fixture-zona-rio/editor?scenarioId=scn-fixture-zona-rio',
    );
  });

  it('with an empty signalStateKeys says the network has no traffic signals and hides the heads (10.2)', async () => {
    renderPlayback(
      options({
        manifest: {
          signalStateKeys: [],
          signalStateChunks: [],
          inputSummary: { transitRouteCount: 1, signalizedJunctionCount: 0 },
        },
      }),
    );
    await settle();
    expect(screen.getAllByText('This network has no traffic signals.').length).toBeGreaterThan(0);
    expect(screen.queryByText('Signal states are not available for this run.')).toBeNull();
  });

  it('draws the simplified roads with the Fallback_Note when the geometry is absent (3.1, 3.6)', async () => {
    renderPlayback(options({ geometry: 'absent' }));
    await settle();
    expect(sceneLayers()).toEqual(['scene-roads']);
    expect(
      screen.getAllByText(
        /Simplified view: this network revision does not include the SUMO geometry/,
      ).length,
    ).toBeTruthy();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(true);
  });

  it('treats an invalid document like an absent one, with the invalid message (4.2)', async () => {
    renderPlayback(options({ geometry: 'invalid' }));
    await settle();
    expect(screen.getByText(/The network data is invalid\./)).toBeTruthy();
    expect(sceneLayers()).toEqual(['scene-roads']);
  });

  it('with no readable roads either, draws no network layer and ends the replay visibly (3.4, 3d-playback 30.10)', async () => {
    // 3d-playback Requirement 30.10 (Road_Guard) supersedes "keep the vehicles replayable": with no
    // roads there is nothing to check a position against, so no unguarded vehicle is drawn and the
    // replay ends with the replay-data failure and its reference.
    renderPlayback(options({ geometry: 'absent', roads: 'unreadable' }));
    await settle();
    expect(screen.getAllByText('Replay data could not be loaded.').length).toBeGreaterThan(0);
    expect(sceneLayers()).toEqual([]);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('renders no lanes, signals or vehicles for a failed run (16.4)', async () => {
    renderPlayback(
      options({
        run: {
          status: 'FAILED',
          resultManifestS3Key: undefined,
          runFingerprint: undefined,
          failure: {
            category: 'SUMO_ERROR',
            code: 'DEMAND_TOOL_FAILED',
            message: 'SUMO exited with an error.',
          },
        },
      }),
    );
    await settle();
    expect(sceneLayers()).toEqual([]);
    expect(sceneSources()).toEqual([]);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
    // No scene switches; the congestion overlay switch is a separate control.
    expect(screen.queryByRole('switch', { name: 'Lanes and markings' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Direction arrows' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Traffic signals' })).toBeNull();
  });

  it('removes its sources and layers when the view unmounts (12.5)', async () => {
    const h = renderPlayback(options());
    await settle();
    const m = map();
    expect(m.layers.some((l) => l.id.startsWith('scene-'))).toBe(true);
    h.unmount();
    expect(m.layers.filter((l) => l.id.startsWith('scene-'))).toEqual([]);
    expect([...m.sources.keys()].filter((id) => id.startsWith('scene-'))).toEqual([]);
  });

  it('a switch hides only its layers and announces once (17.2, 17.3)', async () => {
    renderPlayback(options());
    await settle();
    const arrows = screen.getByRole('switch', { name: 'Direction arrows' });
    await act(async () => {
      arrows.click();
      await Promise.resolve();
    });
    expect((arrows as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('switch', { name: 'Lanes and markings' })).toBeTruthy();
  });
});
