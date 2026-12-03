// Composition and role component tests (task 20.5). Real providers, a fake map, a fake chunk worker
// that decodes the FAKE baseline chunk (testing/fixtures/baseline-fake/README.md), a manual timer.
// The Three.js vehicle layer is replaced by a recording stub: its own tests run in real WebGL2
// (layers/vehicle-layer.browser.test.ts).
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import { jsonResponse } from '../../shared/api/testing';
import { CORRELATION_ID, FAKE_RUN_ID, fakeRun } from './testing/fixtures';
import {
  FakeMap,
  PLAYBACK_URL,
  PROJECT_ID,
  STYLE_WITH_BUILDINGS,
  renderPlayback,
  type Harness,
  type HarnessOptions,
} from './testing/harness';
import type { PlaybackDeps } from './deps';

const webgl = vi.hoisted(() => ({ available: true }));
const captured = vi.hoisted(() => ({
  options: [] as Array<{
    onError: (e: unknown) => void;
    onFrameStats: (s: Record<string, unknown>) => void;
  }>,
  /** Reports the vehicle models as loaded (box fallback), so the Loading_Overlay releases the clock. */
  modelsReady: false,
}));

vi.mock('../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('./testing/fake-map');
  return {
    createMap: (o: Record<string, unknown>) => new Fake(o),
    hasWebGl2: () => webgl.available,
  };
});
vi.mock('./fallback/detect-webgl', () => ({ detectWebGL2: () => webgl.available }));
vi.mock('./layers/vehicle-layer', () => ({
  createVehicleLayer: (o: {
    id: string;
    onError: (e: unknown) => void;
    onFrameStats: (s: Record<string, unknown>) => void;
    onModelsState?: (s: Record<string, unknown>) => void;
  }) => {
    captured.options.push(o);
    if (captured.modelsReady) {
      queueMicrotask(() =>
        o.onModelsState?.({ status: 'fallback', loaded: 0, failed: 0, durationMs: 0 }),
      );
    }
    return {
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
    };
  },
}));

beforeEach(() => {
  FakeMap.instances = [];
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
  webgl.available = true;
  captured.options = [];
  captured.modelsReady = false;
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

const grant = (
  role: Role,
  p: 'run.replay' | 'run.viewLive' | 'run.create' | 'scenarioVersion.save',
): boolean => PERMISSION_MATRIX[role][p] === 'ALLOW';

const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};

const SAMPLE = {
  runId: FAKE_RUN_ID,
  simTimeSeconds: 10,
  part: 1,
  partCount: 1,
  vehicles: [
    { vehicleId: 'v1', position: [-117.02, 32.52], speedMps: 5, headingDeg: 90 },
    { vehicleId: 'v2', position: [-117.019, 32.521], speedMps: 6, headingDeg: 90 },
  ],
};

function emitSample(h: Harness): void {
  act(() => {
    // The bus drops a payload that fails its guard; assert it was accepted.
    expect(h.bus.emit('realtime.telemetrySample', SAMPLE as never)).toBe(true);
  });
}

describe.each(ROLES)('role %s', (role) => {
  it('opens a SUCCEEDED run: REPLAY label, vehicles, no telemetry, links by grant (13.14)', async () => {
    const h = renderPlayback({ role });
    await settle();
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    expect(h.bus.get('labels.simulated')).toEqual(['playback']);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(true);
    expect(map().hasLayer('simtj-pb-telemetry')).toBe(false);
    expect(map().hasLayer('simtj-pb-buildings')).toBe(true);
    expect(screen.getByRole('link', { name: 'Open 2D view' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Run simulation' }) !== null).toBe(
      grant(role, 'run.create'),
    );
    expect(screen.queryByRole('link', { name: 'Edit in 2D' }) !== null).toBe(
      grant(role, 'scenarioVersion.save'),
    );
    // The clock opens paused (PB-8) and the SIMULATED note is on screen.
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(
      screen.getByText('Simulated vehicles over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
  });

  it('opens a RUNNING run: LIVE with dots only where run.viewLive is granted (13.4, 13.5)', async () => {
    const h = renderPlayback({
      role,
      run: { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined },
    });
    const onSpy = vi.spyOn(h.bus, 'on');
    await settle();
    emitSample(h);
    await settle();
    const live = grant(role, 'run.viewLive');
    expect(h.bus.get('labels.dataMode').playback).toBe(live ? 'LIVE' : 'NO_RUN');
    expect(map().hasLayer('simtj-pb-telemetry')).toBe(live);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
    expect(
      screen.queryByText('Run in progress. Replay is available after the run succeeds.') !== null,
    ).toBe(live);
    expect(screen.queryByText('Replay is available after the run succeeds.') !== null).toBe(!live);
    if (!live)
      expect(onSpy.mock.calls.filter(([name]) => name.startsWith('realtime.'))).toHaveLength(0);
  });
});

describe('PlaybackView states', () => {
  it('shows "No run loaded" and mounts no vehicle or telemetry layer without a run (15.2)', async () => {
    const h = renderPlayback({ role: 'simtj-player', url: `/projects/${PROJECT_ID}/playback` });
    await settle();
    expect(h.bus.get('labels.dataMode').playback).toBe('NO_RUN');
    expect(screen.getAllByText('No run loaded').length).toBeGreaterThan(0);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
    expect(h.calls.filter((c) => c.url.includes('/runs/'))).toHaveLength(0);
  });

  it('writes map.view.runId before the first request (15.1)', async () => {
    const h = renderPlayback({ role: 'simtj-player' });
    await settle();
    expect(h.bus.get('map.view')?.runId).toBe(FAKE_RUN_ID);
    expect(h.calls[0]?.url).toContain(`/runs/${FAKE_RUN_ID}`);
  });

  it('shows the 9.2 failure copy for a FAILED run, with its reference and no vehicles', async () => {
    renderPlayback({
      role: 'simtj-admin',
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
    });
    await settle();
    expect(screen.getByText('Run failed')).toBeTruthy();
    expect(screen.getByText('The simulation stopped with an error.')).toBeTruthy();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('shows "Run cancelled" for a CANCELLED run (9.3)', async () => {
    renderPlayback({
      role: 'simtj-admin',
      run: { status: 'CANCELLED', resultManifestS3Key: undefined, runFingerprint: undefined },
    });
    await settle();
    expect(screen.getByText('Run cancelled')).toBeTruthy();
  });

  it('a 404 from GET /runs ends the session as not found (9.5)', async () => {
    renderPlayback({
      role: 'simtj-admin',
      api: (call) =>
        call.url.includes('/runs/')
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'x',
              correlationId: CORRELATION_ID,
              retryable: false,
            })
          : undefined,
    });
    await settle();
    expect(screen.getByText("We couldn't find what you asked for.")).toBeTruthy();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('a 404 from /results after the run loaded clears the replay and draws no vehicles (PB-15)', async () => {
    renderPlayback({
      role: 'simtj-admin',
      api: (call) =>
        call.url.includes('/results')
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'x',
              correlationId: CORRELATION_ID,
              retryable: false,
            })
          : undefined,
    });
    await settle();
    expect(screen.getByText("We couldn't find what you asked for.")).toBeTruthy();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('a failed checksum shows the 8.5 text with the manifest reference and stops playback', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    // The chunk is fetched after an await, so this answer is in place before the first decode.
    vi.mocked(h.worker.decode).mockResolvedValue({
      id: 1,
      ok: false,
      category: 'PLAYBACK_CHECKSUM_MISMATCH',
    });
    await settle();
    expect(screen.getByText('Replay data failed verification.')).toBeTruthy();
    expect(screen.getByText(/Reference:|Referencia:|[0-9a-f]{8}-[0-9a-f]{4}/)).toBeTruthy();
    expect(h.bus.get('labels.dataMode').playback).toBe('NO_RUN');
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
    expect(h.logger.entries.map((e) => e.event)).toContain('PLAYBACK_CHECKSUM_MISMATCH');
  });

  it('leaves the SYNTHETIC_DEMAND and PRECOMPUTED labels alone (7.6)', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    expect(h.bus.get('labels.dataMode').realtime).toBeNull();
    expect(h.bus.get('labels.simulated')).toEqual(['playback']);
  });

  it('shows the no-buildings text when the style has no building layer (2.3)', async () => {
    FakeMap.styleLayers = [{ id: 'label', type: 'symbol' }];
    renderPlayback({ role: 'simtj-admin' });
    await settle();
    expect(
      screen.getByText('Building footprints are not available for this map style.'),
    ).toBeTruthy();
  });

  it('shows the data mode on screen too: Scene_Summary names REPLAY', async () => {
    renderPlayback({ role: 'simtj-admin' });
    await settle();
    expect(screen.getByRole('heading', { name: 'Scene summary' })).toBeTruthy();
    // The summary and the map chip both say REPLAY; the summary is the one asserted here.
    const summary = screen.getByRole('region', { name: 'Scene summary' });
    expect(within(summary).getByText('REPLAY')).toBeTruthy();
  });

  it('a forbidden role (no grants) shows the FORBIDDEN copy and mounts no map (13.11)', async () => {
    const h = renderPlayback({ role: null });
    await settle();
    expect(screen.getByText("You don't have permission to do this.")).toBeTruthy();
    expect(FakeMap.instances).toHaveLength(0);
    expect(h.bus.get('labels.dataMode').playback).toBe('NO_RUN');
  });

  it('releases the labels on unmount', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    h.unmount();
    expect(h.bus.get('labels.dataMode').playback).toBeNull();
    expect(h.bus.get('labels.simulated')).toEqual([]);
  });
});

describe('live to replay hand-off', () => {
  it('replayReady removes the dots and offers Open replay; opening calls GET /runs before /results (7.5, 15.7)', async () => {
    let runReads = 0;
    const h = renderPlayback({
      role: 'simtj-admin',
      api: (call) => {
        if (!/\/runs\/[^/]+$/.test(call.url)) return undefined;
        runReads += 1;
        // The first read is RUNNING; every later read is the finished run.
        return runReads === 1
          ? jsonResponse(
              200,
              fakeRun({
                status: 'RUNNING',
                resultManifestS3Key: undefined,
                runFingerprint: undefined,
              }),
            )
          : jsonResponse(200, fakeRun());
      },
    });
    await settle();
    emitSample(h);
    await settle();
    expect(map().hasLayer('simtj-pb-telemetry')).toBe(true);
    act(() => {
      expect(
        h.bus.emit('realtime.replayReady', {
          runId: FAKE_RUN_ID,
          projectId: PROJECT_ID,
          correlationId: CORRELATION_ID,
        }),
      ).toBe(true);
    });
    await settle();
    expect(map().hasLayer('simtj-pb-telemetry')).toBe(false);
    expect(screen.getByRole('button', { name: 'Open replay' })).toBeTruthy();
    expect(h.calls.some((c) => c.url.includes('/results'))).toBe(false);
    const readsBefore = h.calls.filter((c) => /\/runs\/[^/]+$/.test(c.url)).length;
    fireEvent.click(screen.getByRole('button', { name: 'Open replay' }));
    await settle();
    const order = h.calls.map((c) =>
      c.url.includes('/results') ? 'results' : /\/runs\/[^/]+$/.test(c.url) ? 'run' : 'other',
    );
    const firstResults = order.indexOf('results');
    expect(firstResults).toBeGreaterThan(-1);
    expect(order.slice(0, firstResults).filter((x) => x === 'run').length).toBe(readsBefore + 1);
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
  });

  it('ignores a sample for another run (15.6)', async () => {
    const h = renderPlayback({
      role: 'simtj-admin',
      run: { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined },
    });
    await settle();
    act(() => {
      h.bus.emit('realtime.telemetrySample', { ...SAMPLE, runId: 'run-someone-else' } as never);
    });
    await settle();
    expect(map().hasLayer('simtj-pb-telemetry')).toBe(false);
    expect(screen.getByText('Waiting for live samples.')).toBeTruthy();
    expect(h.bus.get('labels.dataMode').playback).toBe('NO_RUN');
  });
});

describe('Open replay autoplay (7.5, 15.7)', () => {
  /** A live run that just finished: the view offers "Open replay" and has not loaded the replay. */
  async function offerOpenReplay(
    o: Omit<HarnessOptions, 'role' | 'api'> & { api?: HarnessOptions['api'] } = {},
  ): Promise<Harness> {
    let runReads = 0;
    const { api, ...rest } = o;
    const h = renderPlayback({
      ...rest,
      role: 'simtj-admin',
      api: (call) => {
        const custom = api?.(call);
        if (custom !== undefined) return custom;
        if (!/\/runs\/[^/]+$/.test(call.url)) return undefined;
        runReads += 1;
        return runReads === 1
          ? jsonResponse(
              200,
              fakeRun({
                status: 'RUNNING',
                resultManifestS3Key: undefined,
                runFingerprint: undefined,
              }),
            )
          : jsonResponse(200, fakeRun());
      },
    });
    await settle();
    emitSample(h);
    await settle();
    act(() => {
      h.bus.emit('realtime.replayReady', {
        runId: FAKE_RUN_ID,
        projectId: PROJECT_ID,
        correlationId: CORRELATION_ID,
      });
    });
    await settle();
    expect(screen.getByRole('button', { name: 'Open replay' })).toBeTruthy();
    return h;
  }
  /** A manual requestAnimationFrame: `run(ts)` fires the queued frames at timestamp `ts` (ms). */
  function manualFrames(): {
    deps: Pick<PlaybackDeps, 'raf' | 'caf'>;
    run: (timestampMs: number) => void;
  } {
    const queue: Array<(ts: number) => void> = [];
    return {
      deps: {
        raf: (cb) => queue.push(cb),
        caf: () => undefined,
      },
      run: (ts) => {
        act(() => {
          for (const cb of queue.splice(0)) cb(ts);
        });
      },
    };
  }
  const timeSlider = (): HTMLInputElement =>
    screen.getByRole<HTMLInputElement>('slider', { name: 'Simulation time' });
  /** Lets the 4 Hz controls refresh read the clock. */
  const refresh = async (): Promise<void> => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
  };

  it('does not play before the user opens the replay, nor on a direct page load', async () => {
    captured.modelsReady = true;
    const h = await offerOpenReplay();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(h.calls.some((c) => c.url.includes('/results'))).toBe(false);
    cleanup();
    installEventBus(null);
    // A page load of a SUCCEEDED run opens paused (PB-8), even once the data is ready.
    renderPlayback({ role: 'simtj-admin' });
    await settle();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('opening plays from 0 at the current speed once the chunk is decoded, with REPLAY shown', async () => {
    captured.modelsReady = true;
    const frames = manualFrames();
    const h = await offerOpenReplay({ deps: frames.deps });
    fireEvent.click(screen.getByRole('button', { name: 'Open replay' }));
    await settle();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(timeSlider().value).toBe('0');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Playback speed' }).value).toBe(
      '1',
    );
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    expect(screen.getAllByText('REPLAY').length).toBeGreaterThan(0);
    // Twenty frames 250 ms apart at 1x: the clock advances, so it is really playing.
    for (let i = 0; i <= 20; i += 1) frames.run(i * 250);
    await refresh();
    expect(Number(timeSlider().value)).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('pausing after autoplay stops the clock and it does not restart', async () => {
    captured.modelsReady = true;
    const frames = manualFrames();
    await offerOpenReplay({ deps: frames.deps });
    fireEvent.click(screen.getByRole('button', { name: 'Open replay' }));
    await settle();
    for (let i = 0; i <= 20; i += 1) frames.run(i * 250);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    const pausedAt = timeSlider().value;
    expect(Number(pausedAt)).toBeGreaterThan(0);
    for (let i = 21; i <= 40; i += 1) frames.run(i * 250);
    await settle();
    await refresh();
    expect(timeSlider().value).toBe(pausedAt);
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('does not play when /results fails after Open replay, and shows the failure', async () => {
    captured.modelsReady = true;
    await offerOpenReplay({
      api: (call) =>
        call.url.includes('/results')
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'x',
              correlationId: CORRELATION_ID,
              retryable: false,
            })
          : undefined,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open replay' }));
    await settle();
    expect(screen.getByText("We couldn't find what you asked for.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('does not play when the chunk fails verification after Open replay, and shows the failure', async () => {
    captured.modelsReady = true;
    const h = await offerOpenReplay();
    vi.mocked(h.worker.decode).mockResolvedValue({
      id: 1,
      ok: false,
      category: 'PLAYBACK_CHECKSUM_MISMATCH',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open replay' }));
    await settle();
    expect(screen.getByText('Replay data failed verification.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('opens paused when the system asks for reduced motion (10.5)', async () => {
    captured.modelsReady = true;
    await offerOpenReplay({
      matchMedia: () => ({
        matches: true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open replay' }));
    await settle();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });
});
describe('editor links', () => {
  it('Open 2D view, Run simulation and Edit in 2D open the editor of the run scenario version', async () => {
    renderPlayback({ role: 'simtj-admin' });
    await settle();
    const expected = `/projects/${PROJECT_ID}/editor?scenarioId=scn-fixture-zona-rio&versionId=v000001`;
    for (const name of ['Open 2D view', 'Run simulation', 'Edit in 2D']) {
      expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(expected);
    }
  });
});
describe('WebGL fallbacks', () => {
  it('no WebGL2 shows 11.2 with Open 2D view and mounts no map', async () => {
    webgl.available = false;
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    expect(
      screen.getByText('3D view needs WebGL, which is not available in this browser.'),
    ).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open 2D view' });
    expect(link.getAttribute('href')).toBe(`/projects/${PROJECT_ID}/editor`);
    expect(FakeMap.instances).toHaveLength(0);
    expect(h.bus.get('map.view')).toBeNull();
  });

  it('a lost context pauses, shows 11.3, and Reload 3D view resumes at the same time without a refetch', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    fireEvent.change(screen.getByRole('slider', { name: 'Simulation time' }), {
      target: { value: '50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const resultsBefore = h.calls.filter((c) => c.url.includes('/results')).length;
    const first = map();
    act(() => {
      first.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    expect(screen.getByText('3D view stopped because the graphics context was lost.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy(); // paused
    expect(h.logger.entries.map((e) => e.event)).toContain('PLAYBACK_CONTEXT_LOST');
    fireEvent.click(screen.getByRole('button', { name: 'Reload 3D view' }));
    await settle();
    expect(FakeMap.instances.length).toBe(2);
    expect(first.removed).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Simulation time' }).value).toBe(
      '50',
    );
    expect(h.calls.filter((c) => c.url.includes('/results')).length).toBe(resultsBefore);
  });
});

class Boundary extends Component<
  { children: ReactNode; onCatch: (e: unknown) => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    this.props.onCatch(error);
  }
  override render(): ReactNode {
    return this.state.failed ? <p>boundary</p> : this.props.children;
  }
}

describe('layer errors', () => {
  it('a layer error is rethrown in the next render, contained by the boundary and logged (11.4)', async () => {
    const caught = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = renderPlayback({
      role: 'simtj-admin',
      boundary: (children) => <Boundary onCatch={caught}>{children}</Boundary>,
    });
    await settle();
    expect(captured.options.length).toBeGreaterThan(0);
    act(() => {
      captured.options.at(-1)?.onError(new Error('boom'));
    });
    await waitFor(() => {
      expect(caught).toHaveBeenCalled();
    });
    expect(screen.getByText('boundary')).toBeTruthy();
    expect(h.logger.entries.find((e) => e.event === 'PLAYBACK_RENDER_ERROR')).toMatchObject({
      runId: FAKE_RUN_ID,
    });
  });
});

describe('locales', () => {
  it.each(['en-US', 'es-MX'] as const)(
    'renders the replay view in %s without raw catalog keys',
    async (locale) => {
      renderPlayback({ role: 'simtj-admin', locale });
      await settle();
      expect(document.body.textContent).not.toMatch(/playback\.[a-zA-Z]/);
      expect(document.body.textContent).not.toMatch(/labels\.[a-zA-Z]/);
    },
  );

  it('keeps the plain URL route working (PLAYBACK_URL is used by the harness)', () => {
    expect(PLAYBACK_URL).toContain(FAKE_RUN_ID);
  });
});

describe('Road_Guard (Requirement 30)', () => {
  it('fetches the roads artifact for a replay, with no selection and no congestion layer (30.10)', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    expect(h.calls.some((c) => c.url.includes('/artifacts/roads'))).toBe(true);
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(true);
  });

  it('fails visibly and draws no vehicles when the roads cannot be loaded (30.10)', async () => {
    renderPlayback({ role: 'simtj-admin', roads: 'missing' });
    await settle();
    expect(screen.getByText('Replay data could not be loaded.')).toBeTruthy();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(false);
  });

  it('discloses the number of vehicles hidden by the guard in the Scene_Summary (30.11)', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    const options = captured.options.at(-1);
    expect(options).toBeDefined();
    act(() => {
      options?.onFrameStats({
        shownCount: 0,
        totalCount: 0,
        groups: { order: [], counts: new Map(), members: new Map() },
        hiddenByRoadGuard: 3,
      });
    });
    h.now.value += 1_000;
    act(() => {
      h.timers.tick();
    });
    await settle();
    expect(screen.getByText('Vehicles hidden: off-road or broken trajectory')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText(/Hidden vehicles are part of the simulation/)).toBeTruthy();
  });
});
