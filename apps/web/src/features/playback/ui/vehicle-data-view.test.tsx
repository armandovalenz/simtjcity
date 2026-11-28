// The vehicle data pill and the hover wiring inside the real 3D view (Requirements 29.1, 29.4), over
// the fake map, the FAKE baseline chunk and a stubbed vehicle layer (real WebGL is a browser test).
// The fake chunk has one vehicle that exists from 25 s to 107 s.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { FakeMap, STYLE_WITH_BUILDINGS, renderPlayback } from '../testing/harness';
import { PRESIGNED_URL } from '../testing/fixtures';
const created = vi.hoisted(() => ({
  layers: [] as Array<{ setHover: Mock }>,
  modelsReady: false,
}));
vi.mock('../../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('../testing/fake-map');
  return { createMap: (o: Record<string, unknown>) => new Fake(o), hasWebGl2: () => true };
});
vi.mock('../fallback/detect-webgl', () => ({ detectWebGL2: () => true }));
vi.mock('../layers/vehicle-layer', () => ({
  createVehicleLayer: (o: { id: string; onModelsState?: (s: Record<string, unknown>) => void }) => {
    if (created.modelsReady) {
      queueMicrotask(() =>
        o.onModelsState?.({ status: 'fallback', loaded: 0, failed: 0, durationMs: 0 }),
      );
    }
    const layer = {
      id: o.id,
      type: 'custom',
      renderingMode: '3d',
      render: () => undefined,
      setTrackWindow: vi.fn(),
      setShownLimit: vi.fn(),
      setTerrainOn: vi.fn(),
      setSelection: vi.fn(),
      setHover: vi.fn(),
      invalidate: vi.fn(),
      meshes: () => new Map(),
      renderer: () => null,
    };
    created.layers.push(layer);
    return layer;
  },
}));
vi.mock('../layers/pedestrian-layer', () => ({
  createPedestrianLayer: (o: {
    id: string;
    onModelsState?: (s: Record<string, unknown>) => void;
  }) => {
    // The harness serves roads (Road_Guard), so the ambient figures are planned and the overlay
    // waits for their models too; report them ready together with the vehicle models.
    if (created.modelsReady) {
      queueMicrotask(() =>
        o.onModelsState?.({ status: 'fallback', loaded: 0, failed: 0, durationMs: 0 }),
      );
    }
    return {
      id: o.id,
      type: 'custom',
      renderingMode: '3d',
      render: () => undefined,
      setPlan: vi.fn(),
      setTerrainOn: vi.fn(),
      setSelection: vi.fn(),
      onSeek: vi.fn(),
      invalidate: vi.fn(),
    };
  },
}));
beforeEach(() => {
  FakeMap.instances = [];
  created.layers = [];
  created.modelsReady = false;
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  vi.restoreAllMocks();
});
const wait = async (ms: number): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await wait(0);
};
const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};
const seekTo = (seconds: number): void => {
  fireEvent.change(screen.getByRole('slider', { name: 'Simulation time' }), {
    target: { value: String(seconds) },
  });
};
describe('vehicle data pill in the view (29.1)', () => {
  it('stays out of the way once the replay is loaded, and the status region is mounted', async () => {
    renderPlayback({ role: 'simtj-player' });
    await settle();
    await wait(400);
    expect(screen.queryByTestId('vehicle-loading-pill')).toBeNull();
    const chips = screen.getByTestId('status-chips');
    expect(chips.contains(screen.getByTestId('vehicle-data-status'))).toBe(true);
  });
  it('is not shown while the first load is held behind the Loading_Overlay', async () => {
    renderPlayback({
      role: 'simtj-player',
      // The chunk response never arrives: the first load is the overlay's, not the pill's.
      deps: {
        fetchFn: () => new Promise<Response>(() => undefined),
      },
    });
    await settle();
    await wait(400);
    expect(PRESIGNED_URL).toBeTruthy();
    expect(screen.queryByTestId('loading-overlay')).not.toBeNull();
    expect(screen.queryByTestId('vehicle-loading-pill')).toBeNull();
  });
  it('says there are no vehicles at a time with none, and clears it where there is one', async () => {
    // Models are ready (box fallback), so the Loading_Overlay is gone and the hint may show.
    created.modelsReady = true;
    renderPlayback({ role: 'simtj-player' });
    await settle();
    seekTo(2);
    await wait(300);
    expect(screen.queryByTestId('vehicle-empty-hint')?.textContent).toBe(
      'No vehicles at this time',
    );
    seekTo(30);
    await wait(300);
    expect(screen.queryByTestId('vehicle-empty-hint')).toBeNull();
  });
});
describe('hover in the view (29.4)', () => {
  it('moves the cursor and passes the hovered id to the vehicle layer, one pick per frame', async () => {
    const frames: Array<() => void> = [];
    renderPlayback({
      role: 'simtj-player',
      deps: {
        raf: (cb) =>
          frames.push(() => {
            cb(0);
          }),
        caf: () => undefined,
      },
    });
    await settle();
    seekTo(30);
    await settle();
    const m = map();
    // Every vehicle projects to (100, 100): a pointer there is on the fake chunk's vehicle.
    m.project = () => ({ x: 100, y: 100 });
    const canvas = m.getCanvas();
    const move = (x: number, y: number): void => {
      canvas.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: x, clientY: y }));
    };
    const runFrames = (): void => {
      act(() => {
        for (const f of frames.splice(0)) f();
      });
    };
    const before = frames.length;
    move(100, 100);
    move(101, 100);
    move(102, 100);
    // Playback loop frames may be queued too; hover adds one of its own per frame, not three.
    expect(frames.length - before).toBeLessThanOrEqual(1);
    runFrames();
    const layer = created.layers.at(-1);
    expect(layer?.setHover).toHaveBeenLastCalledWith(expect.any(String));
    expect(canvas.style.cursor).toBe('pointer');
    move(900, 900);
    runFrames();
    expect(layer?.setHover).toHaveBeenLastCalledWith(null);
    expect(canvas.style.cursor).toBe('');
  });
});
