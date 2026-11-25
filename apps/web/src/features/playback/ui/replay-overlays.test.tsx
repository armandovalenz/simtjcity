// The 3D replay overlays in the real view: panels, chips, player bar, snackbars, shortcuts card,
// selection card and fullscreen, over a fake map, the FAKE baseline chunk and stubbed vehicle and
// pedestrian layers (their real-WebGL tests are browser tests). The fake chunk has one vehicle
// that exists from 25 s to 107 s.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import * as announceModule from '../../../shared/a11y/announce';
import { installEventBus } from '../../../shared/events/use-bus';
import { setSelectedEdge } from '../session/shared-view';
import { FakeMap, STYLE_WITH_BUILDINGS, renderPlayback, type Harness } from '../testing/harness';

const webgl = vi.hoisted(() => ({ available: true }));
const created = vi.hoisted(() => ({ vehicleLayers: [] as Array<{ setSelection: Mock }> }));
vi.mock('../../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('../testing/fake-map');
  return {
    createMap: (o: Record<string, unknown>) => new Fake(o),
    hasWebGl2: () => webgl.available,
  };
});
vi.mock('../fallback/detect-webgl', () => ({ detectWebGL2: () => webgl.available }));
vi.mock('../layers/vehicle-layer', () => ({
  createVehicleLayer: (o: { id: string }) => {
    const layer = {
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
    created.vehicleLayers.push(layer);
    return layer;
  },
}));
vi.mock('../layers/pedestrian-layer', () => ({
  createPedestrianLayer: (o: { id: string }) => ({
    id: o.id,
    type: 'custom',
    renderingMode: '3d',
    render: () => undefined,
    setPlan: vi.fn(),
    setTerrainOn: vi.fn(),
    setSelection: vi.fn(),
    onSeek: vi.fn(),
    invalidate: vi.fn(),
  }),
}));

beforeEach(() => {
  FakeMap.instances = [];
  created.vehicleLayers = [];
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
  webgl.available = true;
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'fullscreenEnabled');
  Reflect.deleteProperty(document, 'fullscreenElement');
  Reflect.deleteProperty(document, 'exitFullscreen');
  Reflect.deleteProperty(Element.prototype, 'requestFullscreen');
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
async function open(extra: Partial<Parameters<typeof renderPlayback>[0]> = {}): Promise<Harness> {
  const h = renderPlayback({ role: 'simtj-player', ...extra });
  await settle();
  return h;
}
const frame = (): HTMLElement => screen.getByRole('region', { name: '3D replay map and controls' });
const controls = (): HTMLElement => screen.getByRole('group', { name: 'Playback controls' });
const slider = (): HTMLInputElement =>
  screen.getByRole<HTMLInputElement>('slider', { name: 'Simulation time' });
const seekTo = (seconds: number): void => {
  fireEvent.change(slider(), { target: { value: String(seconds) } });
};
const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};

describe('layout: everything lives inside one map frame, in tab order', () => {
  it('holds the chips, both panels, the player bar and the snackbar region', async () => {
    await open();
    const f = frame();
    for (const el of [
      screen.getByRole('group', { name: 'Data labels for this replay' }),
      screen.getByRole('complementary', { name: 'Analysis and scene' }),
      screen.getByRole('complementary', { name: 'Camera' }),
      controls(),
      screen.getByRole('region', { name: 'Notifications' }),
    ]) {
      expect(f.contains(el)).toBe(true);
    }
  });
  it('orders the DOM header, left panel, map, right panel, player bar', async () => {
    await open();
    const heading = screen.getByRole('heading', { level: 1 });
    const left = screen.getByRole('complementary', { name: 'Analysis and scene' });
    const mapEl = screen.getByRole('application', { name: '3D replay scene' });
    const right = screen.getByRole('complementary', { name: 'Camera' });
    const bar = controls();
    const order = [heading, left, mapEl, right, bar];
    for (let i = 0; i + 1 < order.length; i += 1) {
      const a = order[i] as HTMLElement;
      const b = order[i + 1] as HTMLElement;
      expect(
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
        String(i),
      ).toBeTruthy();
    }
  });
  it('keeps the LIVE or REPLAY chip and the SIMULATED and SYNTHETIC DEMAND chips on the map', async () => {
    await open();
    const chips = within(screen.getByRole('group', { name: 'Data labels for this replay' }));
    expect(chips.getByText('REPLAY')).toBeTruthy();
    expect(chips.getByText('SIMULATED')).toBeTruthy();
    expect(chips.getByText('SYNTHETIC DEMAND')).toBeTruthy();
  });
  it('puts the left panel content where it belongs: congestion, terrain, layers, pedestrians', async () => {
    await open();
    const left = within(screen.getByRole('complementary', { name: 'Analysis and scene' }));
    expect(left.getByRole('switch', { name: 'Congestion overlay' })).toBeTruthy();
    expect(left.getByRole('button', { name: 'Terrain' })).toBeTruthy();
    expect(left.getByRole('button', { name: 'Ambient pedestrians (decorative)' })).toBeTruthy();
    expect(left.getByRole('button', { name: 'Show busiest area' })).toBeTruthy();
  });
  it('collapses and expands a panel without unmounting what is inside', async () => {
    await open();
    const toggle = screen.getByRole('button', { name: 'Analysis and scene' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('switch', { name: 'Congestion overlay' })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole('switch', { name: 'Congestion overlay' })).toBeTruthy();
    const camera = screen.getByRole('button', { name: 'Camera', expanded: true });
    fireEvent.click(camera);
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
  });
});

describe('player bar: four groups drive the one clock', () => {
  it('has the four groups and their controls', async () => {
    await open();
    const bar = within(controls());
    for (const name of ['Playback', 'Timeline', 'Speed and repeat']) {
      expect(bar.getByRole('group', { name })).toBeTruthy();
    }
    const main = within(bar.getByRole('group', { name: 'Playback' }));
    for (const name of ['Play', 'Step back', 'Step forward', 'Restart']) {
      expect(main.getByRole('button', { name })).toBeTruthy();
    }
    expect(bar.getByRole('slider', { name: 'Simulation time' })).toBeTruthy();
    expect(bar.getByRole('combobox', { name: 'Playback speed' })).toBeTruthy();
    expect(bar.getByRole('button', { name: 'Repeat' })).toBeTruthy();
  });
  it('shows the current and total time and gives the slider a time as its value text', async () => {
    await open();
    seekTo(30);
    expect(slider().getAttribute('aria-valuetext')).toMatch(/^00:00:30 of \d\d:\d\d:\d\d$/);
    expect(within(controls()).getByText(/^00:00:30 of /)).toBeTruthy();
  });
  it('play, step, restart and speed all change the same clock', async () => {
    await open();
    seekTo(30);
    const step = Number(slider().step);
    fireEvent.click(screen.getByRole('button', { name: 'Step forward' }));
    expect(Number(slider().value)).toBeCloseTo(30 + step, 5);
    fireEvent.click(screen.getByRole('button', { name: 'Step back' }));
    expect(Number(slider().value)).toBeCloseTo(30, 5);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(Number(slider().value)).toBe(0);
    expect(within(controls()).getByText(/^00:00:00 of /)).toBeTruthy();
    const speed = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Playback speed' });
    fireEvent.change(speed, { target: { value: '4' } });
    expect(speed.value).toBe('4');
  });
  it('offers the speeds the clock supports and Repeat as a pressed toggle', async () => {
    await open();
    const speed = screen.getByRole('combobox', { name: 'Playback speed' });
    expect(
      within(speed)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['0.25x', '0.5x', '1x', '2x', '4x', '8x', '16x']);
    const repeat = screen.getByRole('button', { name: 'Repeat' });
    expect(repeat.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(repeat);
    expect(repeat.getAttribute('aria-pressed')).toBe('true');
  });
  it('names every icon button for assistive technology and gives it a tooltip', async () => {
    await open();
    for (const button of within(controls()).getAllByRole('button')) {
      expect(button.getAttribute('aria-label') ?? button.textContent).toBeTruthy();
    }
    for (const name of ['Play', 'Step back', 'Step forward', 'Restart']) {
      const button = screen.getByRole('button', { name });
      act(() => {
        button.focus();
      });
      expect(screen.getByRole('tooltip').textContent).toBe(name);
      act(() => {
        button.blur();
      });
    }
  });
});

describe('snackbars wired to the replay events', () => {
  const host = (): HTMLElement => screen.getByRole('region', { name: 'Notifications' });
  it('says "Playback speed set to 4x." once, without a second announcement', async () => {
    await open();
    const spy = vi.spyOn(announceModule, 'announce');
    fireEvent.change(screen.getByRole('combobox', { name: 'Playback speed' }), {
      target: { value: '4' },
    });
    expect(within(host()).getByText(/Playback speed set to 4x\./)).toBeTruthy();
    expect(host().querySelector('[role="status"]')?.getAttribute('aria-live')).toBe('off');
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it('says "View reset." when the view is reset', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(within(host()).getByText(/View reset\./)).toBeTruthy();
  });
  it('warns when there is no vehicle to follow, by button and by key', async () => {
    await open();
    // At 0 s the fake chunk has no vehicle yet.
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    expect(within(host()).getByText(/No vehicles nearby to follow right now\./)).toBeTruthy();
    expect(within(host()).getByRole('status').getAttribute('data-kind')).toBe('warning');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(within(host()).queryByText(/No vehicles nearby/)).toBeNull();
    fireEvent.keyDown(screen.getByRole('application', { name: '3D replay scene' }), { key: 'v' });
    expect(within(host()).getByText(/No vehicles nearby to follow right now\./)).toBeTruthy();
  });
  it('says "Following Car." when a vehicle is followed', async () => {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    expect(within(host()).getByText(/^Following Car #\S+\.$/)).toBeTruthy();
  });
  it('says the same in es-MX', async () => {
    await open({ locale: 'es-MX' });
    fireEvent.click(screen.getByRole('button', { name: 'Restablecer vista' }));
    const es = screen.getByRole('region', { name: 'Notificaciones' });
    expect(within(es).getByText(/Vista restablecida\./)).toBeTruthy();
  });
  it('shows a failed chunk load as an error snackbar with Retry, and keeps the inline banner', async () => {
    const h = await open({ chunkStatus: 500 });
    expect(screen.getAllByText('Replay data could not be loaded.')).toHaveLength(1);
    const alert = within(host()).getByRole('alert');
    expect(alert.textContent).toContain('The 3D replay could not be loaded.');
    const calls = h.chunkFetch.mock.calls.length;
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await settle();
    expect(h.chunkFetch.mock.calls.length).toBeGreaterThan(calls);
  });
  it('never covers the play controls: the region ends above the bar and sits to the right', async () => {
    await open();
    expect(host().className).toContain('bottom-28');
    expect(host().className).toContain('right-3');
    expect(controls().className).toContain('bottom-8');
  });
});

describe('selection card', () => {
  it('is hidden while nothing is selected', async () => {
    await open();
    expect(screen.queryByTestId('selection-card')).toBeNull();
  });
  it('shows the followed vehicle with its id, class, speed in m/s and km/h, and closes with the follow', async () => {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    const card = within(screen.getByRole('dialog', { name: 'Selected vehicle' }));
    expect(card.getByText(/^#\S+$/)).toBeTruthy();
    expect(card.getByText('Car')).toBeTruthy();
    expect(card.getByText(/^[\d.]+ m\/s \([\d.]+ km\/h\)$/)).toBeTruthy();
    expect(card.getByTestId('vehicle-card-following').textContent).toBe('Following');
    // No field the data does not have.
    expect(screen.getByTestId('vehicle-card').textContent).not.toMatch(/destination|destino/i);
    fireEvent.click(card.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('vehicle-card')).toBeNull();
    // Close ended the follow too: the Camera panel is back to "Follow nearest vehicle".
    expect(screen.getByRole('button', { name: 'Follow nearest vehicle' })).toBeTruthy();
  });
  it('shows a selected road segment with Follow vehicle, and Dismiss clears the selection', async () => {
    const h = await open();
    act(() => {
      setSelectedEdge(h.bus, 'edge-1');
    });
    const card = within(screen.getByTestId('selection-card'));
    expect(card.getByText('edge-1')).toBeTruthy();
    expect(card.getByRole('button', { name: 'Follow vehicle' })).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Dismiss selection' }));
    expect(screen.queryByTestId('selection-card')).toBeNull();
  });
});

describe('select a vehicle on the map without following it (27)', () => {
  /** The vehicle's position, read from what the card asks the map to project. */
  async function selectedByFollowThenClose(): Promise<{ lng: number; lat: number }> {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    const project = vi.spyOn(map(), 'project');
    act(() => {
      map().emit('render');
    });
    const at = project.mock.calls.at(-1)?.[0];
    if (at === undefined) throw new Error('the card did not project the vehicle');
    project.mockRestore();
    fireEvent.click(
      within(screen.getByTestId('vehicle-card')).getByRole('button', { name: 'Close' }),
    );
    return { lng: at[0], lat: at[1] };
  }
  const clickAt = (p: { lng: number; lat: number }): void => {
    const point = map().project([p.lng, p.lat]);
    act(() => {
      map().emit('click', { point });
    });
  };

  it('a click on a car selects it without following: the card shows, the camera and clock do not move', async () => {
    const at = await selectedByFollowThenClose();
    expect(screen.queryByTestId('vehicle-card')).toBeNull();
    const camera = [...map().cameraCalls];
    const time = slider().value;
    clickAt(at);
    const card = within(screen.getByRole('dialog', { name: 'Selected vehicle' }));
    expect(card.getByRole('button', { name: 'Follow vehicle' })).toBeTruthy();
    expect(card.queryByTestId('vehicle-card-following')).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'Stop following' })).toHaveLength(0);
    expect(map().cameraCalls).toEqual(camera);
    expect(slider().value).toBe(time);
    // The ring is drawn for a selected vehicle that is not followed.
    const layer = created.vehicleLayers.at(-1);
    expect(layer?.setSelection.mock.calls.at(-1)?.[0]).toMatchObject({ following: false });
  });

  it('Follow vehicle on the card follows, shows the stronger ring state, and Stop following keeps it selected', async () => {
    const at = await selectedByFollowThenClose();
    clickAt(at);
    fireEvent.click(screen.getByRole('button', { name: 'Follow vehicle' }));
    const layer = created.vehicleLayers.at(-1);
    expect(layer?.setSelection.mock.calls.at(-1)?.[0]).toMatchObject({ following: true });
    // The card and the Camera panel agree (27.9).
    expect(screen.getAllByRole('button', { name: 'Stop following' })).toHaveLength(2);
    expect(screen.getByTestId('vehicle-card-following')).toBeTruthy();
    fireEvent.click(
      within(screen.getByTestId('vehicle-card')).getByRole('button', { name: 'Stop following' }),
    );
    expect(screen.queryAllByRole('button', { name: 'Stop following' })).toHaveLength(0);
    expect(screen.getByTestId('vehicle-card')).toBeTruthy();
    expect(layer?.setSelection.mock.calls.at(-1)?.[0]).toMatchObject({ following: false });
  });

  it('a click on empty map keeps the selection; Escape on the card clears it', async () => {
    const at = await selectedByFollowThenClose();
    clickAt(at);
    act(() => {
      map().emit('click', { point: { x: 9e8, y: 9e8 } });
    });
    expect(screen.getByTestId('vehicle-card')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Focus' }), { key: 'Escape' });
    expect(screen.queryByTestId('vehicle-card')).toBeNull();
    const layer = created.vehicleLayers.at(-1);
    expect(layer?.setSelection.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it('Escape on the map closes the selection and ends the follow in one step (27.4)', async () => {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    expect(screen.getByTestId('vehicle-card')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('application', { name: '3D replay scene' }), {
      key: 'Escape',
    });
    expect(screen.queryByTestId('vehicle-card')).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'Stop following' })).toHaveLength(0);
  });

  it('announces a plain selection once and shows no snackbar for it', async () => {
    const at = await selectedByFollowThenClose();
    const spy = vi.spyOn(announceModule, 'announce');
    clickAt(at);
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      expect.stringMatching(/^Selected Car #\S+\.$/),
    ]);
    // The earlier follow snackbars may still show; the selection itself adds none.
    expect(
      within(screen.getByRole('region', { name: 'Notifications' })).queryByText(/Selected Car/),
    ).toBeNull();
  });

  it('seeking away from a followed vehicle keeps it selected as "Not in the scene", and the follow ends (27.13)', async () => {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    seekTo(5);
    expect(screen.queryAllByRole('button', { name: 'Stop following' })).toHaveLength(0);
    expect(screen.getByTestId('vehicle-card-absent').textContent).toBe(
      'Not in the scene at this time',
    );
    // It exists again at 30 s: a snackbar offers to resume.
    seekTo(30);
    const host = screen.getByRole('region', { name: 'Notifications' });
    expect(within(host).getByText(/is back in the scene\.$/)).toBeTruthy();
    fireEvent.click(within(host).getByRole('button', { name: 'Resume follow' }));
    expect(screen.getAllByRole('button', { name: 'Stop following' })).toHaveLength(2);
  });
});

describe('most active area card', () => {
  it('floats over the map only after the button was used', async () => {
    await open();
    expect(screen.queryByTestId('focus-card')).toBeNull();
    // The fake chunk has no edge metrics, so the button stays disabled with its reason.
    const busiest = screen.getByRole('button', { name: 'Show busiest area' });
    expect((busiest as HTMLButtonElement).disabled).toBe(true);
    // Both the congestion toggle and this button explain it.
    expect(
      screen.getAllByText('Per-road-segment metrics are not available for this run.').length,
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('shortcuts card in the view', () => {
  it('is collapsed by default and the scene is still described by the full list', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Show all shortcuts' })).toBeTruthy();
    const scene = screen.getByRole('application', { name: '3D replay scene' });
    const help = document.getElementById(scene.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toMatch(/Escape/);
    expect(help?.className).toContain('sr-only');
  });
});

describe('fullscreen of the map frame', () => {
  function mockFullscreen(): {
    request: Mock<() => Promise<void>>;
    exit: Mock<() => Promise<void>>;
  } {
    const request = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const exit = vi.fn<() => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    Object.defineProperty(document, 'exitFullscreen', { value: exit, configurable: true });
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
      value: request,
      configurable: true,
      writable: true,
    });
    return { request, exit };
  }
  it('is hidden when the Fullscreen API is unavailable', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });
  it('requests fullscreen on the frame, shows Exit while active, and exits on the second click', async () => {
    const { request, exit } = mockFullscreen();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.contexts[0]).toBe(frame());
    // The controls are inside the element that goes fullscreen, so they stay visible in it.
    expect(frame().contains(controls())).toBe(true);
    Object.defineProperty(document, 'fullscreenElement', { value: frame(), configurable: true });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeTruthy();
    expect(frame().getAttribute('data-fullscreen')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    await settle();
    expect(exit).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(document, 'fullscreenElement');
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
  });
  it('warns when the browser refuses', async () => {
    const { request } = mockFullscreen();
    request.mockImplementation(() => Promise.reject(new Error('denied')));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    await settle();
    expect(screen.getByText(/Full screen could not be started\./)).toBeTruthy();
  });
});

describe('truthfulness and fallbacks keep working', () => {
  it('keeps the simulated disclosure sentence in the scene summary', async () => {
    await open();
    expect(
      screen.getByText('Simulated vehicles over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
  });
  it('still draws the map layers', async () => {
    await open();
    expect(map().hasLayer('simtj-pb-vehicles')).toBe(true);
  });
  it('shows the WebGL fallback with no frame', async () => {
    webgl.available = false;
    await open();
    expect(screen.queryByRole('region', { name: '3D replay map and controls' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open 2D view' })).toBeTruthy();
  });
});
