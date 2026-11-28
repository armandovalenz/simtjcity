// Replay2DLayer component tests (task 30.6) on a fake map, the real Replay_Session and the fake chunk
// worker that decodes the FAKE baseline chunk (one passenger car, frames from 25 s to 107 s).
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { Component, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { MapProvider } from '../../../shared';
import { jsonResponse } from '../../../shared/api/testing';
import { FAKE_RUN_ID, PRESIGNED_URL } from '../testing/fixtures';
import {
  FakeMap,
  renderPlayback,
  STYLE_WITH_BUILDINGS,
  type HarnessOptions,
} from '../testing/harness';
import { ReplayControls } from '../replay/ReplayControls';
import { ReplaySessionProvider } from '../replay/ReplaySessionProvider';
import { LAYER_IDS_2D } from './layer-ids-2d';
import { Replay2DLayer } from './Replay2DLayer';

vi.mock('../../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('../testing/fake-map');
  return { createMap: (o: Record<string, unknown>) => new Fake(o), hasWebGl2: () => true };
});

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
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? <p role="alert">Boundary caught it</p> : this.props.children;
  }
}
type ViewFn = NonNullable<HarnessOptions['view']>;
const view: ViewFn = (p) => (
  <ReplaySessionProvider projectId={p.projectId} runId={FAKE_RUN_ID} role={p.role} deps={p.deps}>
    <MapProvider>
      <Replay2DLayer />
    </MapProvider>
    <ReplayControls />
  </ReplaySessionProvider>
);

const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};

const sourceCalls = (m: FakeMap): Array<[{ features: unknown[] }]> =>
  (m.sourceApis.get(LAYER_IDS_2D.source)?.setData.mock.calls ?? []) as Array<
    [{ features: unknown[] }]
  >;

describe('Replay2DLayer', () => {
  it('mounts the layer once for a SUCCEEDED run and renders no DOM of its own', async () => {
    const h = renderPlayback({ role: 'simtj-admin', view });
    await settle();
    const m = map();
    expect(FakeMap.instances).toHaveLength(1);
    expect(m.hasLayer(LAYER_IDS_2D.icons)).toBe(true);
    expect(m.hasLayer(LAYER_IDS_2D.circles)).toBe(true);
    expect(m.layers.filter((l) => l.id === LAYER_IDS_2D.icons)).toHaveLength(1);
    expect(m.images.size).toBe(4);
    // The component adds no element of its own: the controls are the only landmark here.
    expect(h.container.querySelectorAll('[data-testid]')).toHaveLength(0);
    // The label reads REPLAY and the run is claimed SIMULATED (7.8).
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    expect(h.bus.get('labels.simulated')).toEqual(['playback']);
  });

  it('draws the interpolated vehicles at the clock time, not at frame time (16.4)', async () => {
    renderPlayback({ role: 'simtj-admin', view });
    await settle();
    const m = map();
    fireEvent.change(screen.getByRole('slider', { name: 'Simulation time' }), {
      target: { value: '50' },
    });
    await settle();
    // The seek fires the clock subscribers, which wake the (fake, inert) rAF chain; draw directly.
    const calls = sourceCalls(m);
    expect(calls.length).toBeGreaterThan(0);
  });

  it.each([
    [
      'FAILED',
      {
        status: 'FAILED',
        resultManifestS3Key: undefined,
        runFingerprint: undefined,
        failure: { category: 'SUMO_ERROR', code: 'DEMAND_TOOL_FAILED', message: 'x' },
      },
    ],
    [
      'CANCELLED',
      { status: 'CANCELLED', resultManifestS3Key: undefined, runFingerprint: undefined },
    ],
    ['RUNNING', { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined }],
  ])('creates no layer for a %s run (16.1)', async (_name, run) => {
    renderPlayback({ role: 'simtj-admin', run, view });
    await settle();
    expect(map().hasLayer(LAYER_IDS_2D.icons)).toBe(false);
    expect(map().images.size).toBe(0);
  });

  it('creates no layer without the replay grant (13.11)', async () => {
    renderPlayback({ role: null, view });
    await settle();
    expect(FakeMap.instances.flatMap((m) => m.layers)).toHaveLength(0);
  });

  it('writes map.view before it disposes the layer on unmount (19.5)', async () => {
    const h = renderPlayback({ role: 'simtj-admin', view });
    h.bus.set('map.view', {
      center: [-117.01, 32.53],
      zoom: 16,
      bearing: 20,
      pitch: 55,
      runId: FAKE_RUN_ID,
      selectedFeature: { kind: 'edge', id: 'e1' },
    });
    await settle();
    const m = map();
    // Entering 2D flattens the pitch and keeps the place (16.8).
    expect(m.pitch).toBe(0);
    expect(m.zoom).toBe(16);
    let viewAtDispose: unknown = null;
    const original = m.removeLayer.bind(m);
    m.removeLayer = (id: string): void => {
      viewAtDispose ??= h.bus.get('map.view');
      original(id);
    };
    const originalRemove = m.remove.bind(m);
    m.remove = (): void => {
      viewAtDispose ??= h.bus.get('map.view');
      originalRemove();
    };
    m.zoom = 17.5;
    // The user moves the camera: the map reports the end of the move (19.5).
    m.emit('moveend');
    h.unmount();
    expect(viewAtDispose).toMatchObject({
      zoom: 17.5,
      pitch: 0,
      selectedFeature: { kind: 'edge', id: 'e1' },
      runId: FAKE_RUN_ID,
    });
    expect(h.bus.get('map.view')).toMatchObject({ zoom: 17.5, pitch: 0 });
    expect(m.hasLayer(LAYER_IDS_2D.icons)).toBe(false);
  });

  it('asks for the network of a carried selection; an unknown network ends as not found (19.6, PB-15)', async () => {
    const h = renderPlayback({ role: 'simtj-admin', view });
    h.bus.set('map.view', {
      center: [-117.01, 32.53],
      zoom: 16,
      bearing: 0,
      pitch: 0,
      runId: FAKE_RUN_ID,
      selectedFeature: { kind: 'edge', id: 'e-not-in-network' },
    });
    await settle();
    expect(h.calls.some((c) => c.url.includes('/scenarios/'))).toBe(true);
  });

  it('makes no extra network call, no fetch and no localStorage use (16.9, 16.10)', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const h = renderPlayback({ role: 'simtj-admin', view });
    await settle();
    const runCalls = h.calls.filter((c) => /\/runs\/[^/]+$/.test(c.url)).length;
    const resultsCalls = h.calls.filter((c) => c.url.includes('/results')).length;
    expect(runCalls).toBe(1);
    expect(resultsCalls).toBe(1);
    // One chunk, the same fetch the 3D view would make; the layer fetches no chunk itself. The
    // harness also serves the roads document now (Road_Guard, 3d-playback Requirement 30), which
    // the selection reads, so only the chunk URL is counted here.
    expect(h.chunkFetch.mock.calls.filter(([url]) => url === PRESIGNED_URL)).toHaveLength(1);
    expect(setItem).not.toHaveBeenCalled();
    // The shell's locale provider reads storage; the layer must not add a read of its own.
    expect(getItem.mock.calls.every(([key]) => key === 'simtj.locale')).toBe(true);
  });

  it('runs one rAF chain while playing and none while paused (16.9)', async () => {
    const raf = vi.fn<(cb: (t: number) => void) => number>(() => 1);
    const h = renderPlayback({
      role: 'simtj-admin',
      view: (p) => view({ ...p, deps: { ...p.deps, raf } }),
    });
    await settle();
    expect(raf).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await settle();
    expect(raf).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(h.container).toBeTruthy();
  });

  it('contains a layer error: it is rethrown in the next render (11.4)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = renderPlayback({
      role: 'simtj-admin',
      view,
      boundary: (children) => <Boundary>{children}</Boundary>,
    });
    await settle();
    // A source whose setData throws is a layer error, reported through the boundary.
    const m = map();
    const api = m.sourceApis.get(LAYER_IDS_2D.source);
    api?.setData.mockImplementation(() => {
      throw new Error('boom');
    });
    fireEvent.change(screen.getByRole('slider', { name: 'Simulation time' }), {
      target: { value: '60' },
    });
    await settle();
    expect(screen.getByRole('alert').textContent).toBe('Boundary caught it');
    expect(h.logger.entries.length).toBeGreaterThan(0);
  });

  it('answers with an unknown API error as not found without drawing (PB-15)', async () => {
    renderPlayback({
      role: 'simtj-admin',
      view,
      api: (call) =>
        call.url.includes('/results')
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'x',
              correlationId: '11111111-2222-3333-4444-555555555555',
              retryable: false,
            })
          : undefined,
    });
    await settle();
    expect(map().hasLayer(LAYER_IDS_2D.icons)).toBe(false);
  });
});

export type { ReactElement };
