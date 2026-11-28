// Replay_Session tests (task 29.2): the session, loader and clock are created once per run and
// survive a 3D view re-mount and a switch to the 2D layer (19.3, 19.10).
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { MapProvider } from '../../../shared';
import { FAKE_RUN_ID, PRESIGNED_URL } from '../testing/fixtures';
import {
  FakeMap,
  renderPlayback,
  STYLE_WITH_BUILDINGS,
  type HarnessOptions,
} from '../testing/harness';
import { PlaybackView3D } from '../PlaybackView3D';
import { Replay2DLayer } from '../layers2d/Replay2DLayer';
import { ReplaySessionProvider, useReplaySessionInternal } from './ReplaySessionProvider';

const loaderSpy = vi.hoisted(() => ({ create: vi.fn() }));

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
vi.mock('../chunks/chunk-loader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../chunks/chunk-loader')>();
  loaderSpy.create.mockImplementation(actual.createChunkLoader);
  return { ...actual, createChunkLoader: loaderSpy.create };
});

beforeEach(() => {
  FakeMap.instances = [];
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
  loaderSpy.create.mockClear();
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

function Switcher(): ReactElement {
  const [mode, setMode] = useState<'3d' | 'none' | '2d'>('3d');
  return (
    <>
      <button
        onClick={() => {
          setMode('none');
        }}
      >
        unmount
      </button>
      <button
        onClick={() => {
          setMode('3d');
        }}
      >
        show3d
      </button>
      <button
        onClick={() => {
          setMode('2d');
        }}
      >
        show2d
      </button>
      {mode === '3d' ? <PlaybackView3D /> : null}
      {mode === '2d' ? (
        <MapProvider>
          <Replay2DLayer />
        </MapProvider>
      ) : null}
    </>
  );
}

type ViewFn = NonNullable<HarnessOptions['view']>;
const view: ViewFn = (p) => (
  <ReplaySessionProvider projectId={p.projectId} runId={FAKE_RUN_ID} role={p.role} deps={p.deps}>
    <Switcher />
  </ReplaySessionProvider>
);

describe('Replay_Session', () => {
  it('creates the loader once across two mounts of the 3D view under one provider', async () => {
    const h = renderPlayback({ role: 'simtj-admin', view });
    await settle();
    expect(loaderSpy.create).toHaveBeenCalledTimes(1);
    const results = h.calls.filter((c) => c.url.includes('/results')).length;
    expect(results).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'unmount' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'show3d' }));
    await settle();
    expect(loaderSpy.create).toHaveBeenCalledTimes(1);
    expect(h.calls.filter((c) => c.url.includes('/results')).length).toBe(results);
    expect(h.worker.terminate).not.toHaveBeenCalled();
  });

  it('keeps the loader and the playhead when the 3D view is replaced by the 2D layer (19.3)', async () => {
    const h = renderPlayback({ role: 'simtj-admin', view });
    await settle();
    fireEvent
      .change(screen.getByRole('slider', { name: 'Simulation time' }), {
        target: { value: '50' },
      })
      .valueOf();
    fireEvent.click(screen.getByRole('button', { name: 'show2d' }));
    await settle();
    expect(loaderSpy.create).toHaveBeenCalledTimes(1);
    expect(h.calls.filter((c) => c.url.includes('/results'))).toHaveLength(1);
    // The chunk is fetched once; the roads document (Road_Guard, Requirement 30) is not a chunk.
    expect(h.chunkFetch.mock.calls.filter(([url]) => url === PRESIGNED_URL)).toHaveLength(1);
    expect(FakeMap.instances.at(-1)?.hasLayer('simtj-pb2d-icons')).toBe(true);
  });

  it('starts Repeat off for another run and keeps it for the same run (18.10)', async () => {
    function Probe(): ReactElement {
      const { clock } = useReplaySessionInternal();
      const [text, setText] = useState('');
      return (
        <>
          <button
            onClick={() => {
              clock?.setLoop(true);
            }}
          >
            repeat on
          </button>
          <button
            onClick={() => {
              setText(`loop:${String(clock?.snapshot().loop)}`);
            }}
          >
            read
          </button>
          <p>{text}</p>
        </>
      );
    }
    function Host(p: Parameters<ViewFn>[0]): ReactElement {
      const [runId, setRunId] = useState(FAKE_RUN_ID);
      return (
        <>
          <button
            onClick={() => {
              setRunId('run-another-one');
            }}
          >
            other run
          </button>
          <ReplaySessionProvider projectId={p.projectId} runId={runId} role={p.role} deps={p.deps}>
            <Probe />
          </ReplaySessionProvider>
        </>
      );
    }
    renderPlayback({
      role: 'simtj-admin',
      view: (p) => <Host {...p} />,
    });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'repeat on' }));
    fireEvent.click(screen.getByRole('button', { name: 'read' }));
    expect(screen.getByText('loop:true')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'other run' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'read' }));
    expect(screen.getByText('loop:false')).toBeTruthy();
  });
});
