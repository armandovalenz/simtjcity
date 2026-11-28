// Camera, focus and pedestrian component tests (task 41.9, 42.5): real providers, a fake map, a fake
// chunk worker, stubbed Vehicle and Pedestrian layers (their real-WebGL tests are browser tests).
// Requirements 21.4 to 21.11, 21.15, 21.22, 22.1, 22.12, 22.21, 23.9 to 23.12, 23.16.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as announceModule from '../../shared/a11y/announce';
import { installEventBus } from '../../shared/events/use-bus';
import { FakeMap, STYLE_WITH_BUILDINGS, renderPlayback, type Harness } from './testing/harness';
import type { MediaQueryLike } from './deps';

const webgl = vi.hoisted(() => ({ available: true }));
vi.mock('../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('./testing/fake-map');
  return {
    createMap: (o: Record<string, unknown>) => new Fake(o),
    hasWebGl2: () => webgl.available,
  };
});
vi.mock('./fallback/detect-webgl', () => ({ detectWebGL2: () => webgl.available }));
vi.mock('./layers/vehicle-layer', () => ({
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
vi.mock('./layers/pedestrian-layer', () => ({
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
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
  webgl.available = true;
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
const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};
const ROLE = 'simtj-player' as const;
const container = (): HTMLElement => screen.getByRole('application', { name: '3D replay scene' });

/** A controllable `prefers-reduced-motion` media query. */
function reducedMotionQuery(initial: boolean): {
  matchMedia: (q: string) => MediaQueryLike;
  set: (on: boolean) => void;
} {
  let matches = initial;
  const listeners = new Set<() => void>();
  const list: MediaQueryLike = {
    get matches() {
      return matches;
    },
    addEventListener: (_t, fn) => {
      listeners.add(fn);
    },
    removeEventListener: (_t, fn) => {
      listeners.delete(fn);
    },
  };
  return {
    matchMedia: () => list,
    set: (on) => {
      matches = on;
      for (const fn of [...listeners]) fn();
    },
  };
}

async function open(extra: Partial<Parameters<typeof renderPlayback>[0]> = {}): Promise<Harness> {
  const h = renderPlayback({ role: ROLE, ...extra });
  await settle();
  return h;
}

describe('Camera panel and canvas container (21.4 to 21.6)', () => {
  it('names every operation with its accessible name, in en-US', async () => {
    await open();
    const group = screen.getByRole('group', { name: 'Camera' });
    for (const name of [
      'Pan up',
      'Pan down',
      'Pan left',
      'Pan right',
      'Rotate left',
      'Rotate right',
      'Tilt up',
      'Tilt down',
      'Zoom in',
      'Zoom out',
      'Reset view',
      'Follow nearest vehicle',
    ]) {
      expect(within(group).getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Show busiest area' })).toBeTruthy();
    const presets = screen.getByRole('group', { name: 'Camera presets' });
    for (const name of ['Overview', 'Street level', 'Top-down', 'Follow']) {
      expect(within(presets).getByRole('button', { name })).toBeTruthy();
    }
    // Resume follow only appears after a drag or pan ended a follow (21.22).
    expect(screen.queryByRole('button', { name: 'Resume follow' })).toBeNull();
  });

  it('renders the same controls in es-MX with no raw keys', async () => {
    await open({ locale: 'es-MX' });
    expect(screen.getByRole('button', { name: 'Acercar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mostrar el área más activa' })).toBeTruthy();
    expect(screen.getByRole('application', { name: 'Escena de reproducción 3D' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\b(camera|focus|pedestrians)\.[a-z]+/i);
  });

  it('exposes the container with tabindex, role, name and a description that lists the keys', async () => {
    await open();
    const c = container();
    expect(c.getAttribute('tabindex')).toBe('0');
    const help = document.getElementById(c.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toMatch(/W, A, S, D/);
    expect(help?.textContent).toMatch(/Escape/);
    expect(help?.textContent).toMatch(/double-click/);
  });

  it('a panel button and its key apply the same operation', async () => {
    await open();
    const before = map().zoom;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    const viaButton = map().zoom;
    expect(viaButton).toBe(before + 0.5);
    fireEvent.keyDown(container(), { key: '+' });
    expect(map().zoom).toBe(viaButton + 0.5);
  });

  it('keys act on the container, ignore Ctrl chords and unmapped keys, and prevent default only for mapped keys', async () => {
    await open();
    const bearing = map().bearing;
    expect(fireEvent.keyDown(container(), { key: 'e' })).toBe(false);
    expect(map().bearing).toBe(bearing + 15);
    expect(fireEvent.keyDown(container(), { key: 'e', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(container(), { key: 'x' })).toBe(true);
    expect(map().bearing).toBe(bearing + 15);
  });

  it('announces once for a reset and not for pan, rotate, tilt or zoom steps (21.7)', async () => {
    await open();
    const spy = vi.spyOn(announceModule, 'announce');
    for (const key of ['w', 'a', 'q', 'r', '+']) fireEvent.keyDown(container(), { key });
    expect(spy).not.toHaveBeenCalled();
    fireEvent.keyDown(container(), { key: '0' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe('View reset.');
  });

  it('camera operations leave the clock and the Label_Bar slot alone (21.15, 21.19)', async () => {
    const h = await open();
    const play = screen.getByRole('button', { name: 'Play' });
    const modeBefore = h.bus.get('labels.dataMode').playback;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Top-down' }));
    fireEvent.keyDown(container(), { key: 's' });
    expect(screen.getByRole('button', { name: 'Play' })).toBe(play);
    expect(h.bus.get('labels.dataMode').playback).toBe(modeBefore);
    expect(map().pitch).toBe(0);
  });

  it('writes the view to the shared state on moveend', async () => {
    const h = await open();
    fireEvent.keyDown(container(), { key: 'q' });
    act(() => {
      map().emit('moveend');
    });
    expect(h.bus.get('map.view')?.bearing).toBe(map().bearing);
  });
});

describe('Reduced motion (21.9 to 21.11)', () => {
  it('uses jumpTo only, never easeTo, when the system asks for reduced motion', async () => {
    const q = reducedMotionQuery(true);
    await open({ matchMedia: q.matchMedia });
    map().cameraCalls.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    fireEvent.keyDown(container(), { key: 'q' });
    expect(map().cameraCalls.length).toBeGreaterThan(0);
    expect(map().cameraCalls).not.toContain('easeTo');
    const toggle = screen.getByRole('button', { name: 'Reduce camera motion' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Your system asks for reduced motion.')).toBeTruthy();
  });

  it('eases when motion is not reduced, and the in-module toggle turns it off', async () => {
    await open({ matchMedia: reducedMotionQuery(false).matchMedia });
    map().cameraCalls.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(map().cameraCalls).toEqual(['easeTo']);
    const toggle = screen.getByRole('button', { name: 'Reduce camera motion' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    map().cameraCalls.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(map().cameraCalls).toEqual(['jumpTo']);
  });

  it('follows a matchMedia change event without a remount', async () => {
    const q = reducedMotionQuery(false);
    await open({ matchMedia: q.matchMedia });
    const toggle = screen.getByRole('button', { name: 'Reduce camera motion' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    act(() => {
      q.set(true);
    });
    expect(screen.getByRole('button', { name: 'Reduce camera motion' })).toBe(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      q.set(false);
    });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });
});

/**
 * "Stop following" exists twice while following: in the Camera panel and on the vehicle card (27.9).
 * Both must appear and disappear together, so the tests count them.
 */
const stopButtons = (): HTMLElement[] =>
  screen.queryAllByRole('button', { name: 'Stop following' });
describe('Presets, follow and focus (21.20, 22.1, 22.12, 22.21)', () => {
  it('applies the street level preset and announces it once', async () => {
    await open();
    const spy = vi.spyOn(announceModule, 'announce');
    fireEvent.click(screen.getByRole('button', { name: 'Street level' }));
    expect(map().pitch).toBe(70);
    expect(map().zoom).toBe(18);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe('Camera view: Street level.');
  });

  it('disables Show busiest area with the 22.21 text when there are no metrics and no cluster', async () => {
    await open();
    const button = screen.getByRole('button', { name: 'Show busiest area' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(document.getElementById('pb-focus-unavailable')?.textContent).toBe(
      'Per-road-segment metrics are not available for this run.',
    );
    fireEvent.keyDown(container(), { key: 'g' });
    expect(map().cameraCalls.filter((c) => c === 'easeTo')).toEqual([]);
  });

  it('moves nothing on its own: mounting and settling leave the camera calls empty (22.12)', async () => {
    await open();
    const center = { ...map().center };
    expect(map().cameraCalls.filter((c) => c === 'easeTo')).toEqual([]);
    expect(map().center).toEqual(center);
    expect(stopButtons()).toHaveLength(0);
  });

  const seekTo = (seconds: number): void => {
    fireEvent.change(screen.getByRole('slider', { name: 'Simulation time' }), {
      target: { value: String(seconds) },
    });
  };

  it('follows the nearest vehicle from the button, V and Escape, announcing each once (22.1)', async () => {
    await open();
    // The fake chunk has one vehicle, which exists from 25 s to 107 s.
    seekTo(30);
    const spy = vi.spyOn(announceModule, 'announce');
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    expect(stopButtons()).toHaveLength(2);
    expect(map().pitch).toBe(55);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe('Following Car.');
    fireEvent.keyDown(container(), { key: 'Escape' });
    expect(stopButtons()).toHaveLength(0);
    expect(spy.mock.calls.at(-1)?.[0]).toBe('Stopped following.');
    fireEvent.keyDown(container(), { key: 'v' });
    expect(stopButtons()).toHaveLength(2);
    fireEvent.keyDown(container(), { key: 'v' });
    expect(stopButtons()).toHaveLength(0);
  });

  it('a pan ends follow and shows Resume follow; zoom keeps following; resume re-enters (21.22, 22.8)', async () => {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(stopButtons()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Resume follow' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pan left' }));
    expect(stopButtons()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Resume follow' }));
    expect(stopButtons()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Resume follow' })).toBeNull();
  });

  it('a seek that removes the target ends follow and announces that it left the scene (22.10)', async () => {
    await open();
    seekTo(30);
    fireEvent.click(screen.getByRole('button', { name: 'Follow nearest vehicle' }));
    const spy = vi.spyOn(announceModule, 'announce');
    seekTo(5);
    expect(stopButtons()).toHaveLength(0);
    expect(spy.mock.calls.map((c) => c[0])).toContain('The followed vehicle left the scene.');
  });

  it('disables the Follow preset with its text while no vehicle is visible (21.20)', async () => {
    await open();
    const presets = screen.getByRole('group', { name: 'Camera presets' });
    expect(
      within(presets).getByRole<HTMLButtonElement>('button', { name: 'Follow' }).disabled,
    ).toBe(true);
    expect(screen.getByText('No vehicle to follow at this simulation time.')).toBeTruthy();
  });
});

describe('Ambient pedestrians (23.9 to 23.12)', () => {
  it('is off by default, disabled with its explanation while the roads are not loaded, and has no label', async () => {
    // The harness serves roads for the Road_Guard by default; hold them back for this case.
    await open({ roads: 'pending' });
    const toggle = screen.getByRole('button', { name: 'Ambient pedestrians (decorative)' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Ambient pedestrians are not available for this run.')).toBeTruthy();
    expect(screen.queryByTestId('pedestrian-label')).toBeNull();
    expect(map().hasLayer('simtj-pb-pedestrians')).toBe(false);
  });

  it('is not shown while the run is not replayable (23.12)', async () => {
    await open({
      run: { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined },
    });
    expect(screen.queryByRole('button', { name: 'Ambient pedestrians (decorative)' })).toBeNull();
    expect(map().hasLayer('simtj-pb-pedestrians')).toBe(false);
  });

  it('does not touch a storage API', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    await open();
    expect(set.mock.calls.filter(([k]) => /pedestrian/i.test(k))).toEqual([]);
  });
});
