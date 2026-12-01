// The vehicle data pill and the empty hint (Requirement 29.1): delay, role, text in both locales,
// seek into an unloaded chunk, and never together with the Loading_Overlay.
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackWindow } from '@simtj/playback';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { ChunkLoader } from '../chunks/chunk-loader';
import { OVERLAY_CATALOG_EN, OVERLAY_CATALOG_ES } from './overlay-catalog';
import type { ChunkProgress } from '../chunks/chunk-loader';
import type { TrafficLoading } from './scene-status';
import { TrafficLoadingCard } from './TrafficLoadingCard';
import {
  VEHICLE_LOADING_DELAY_MS,
  VehicleDataIndicator,
  type VehicleDataIndicatorProps,
} from './VehicleDataIndicator';
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const track = (id: string, t0: number, t1: number) => ({
  vehicleId: id,
  vehicleType: 'passenger',
  times: Float64Array.of(t0, t1),
  lon: Float64Array.of(-117, -117),
  lat: Float64Array.of(32, 32),
  speedMps: Float64Array.of(5, 5),
  headingDeg: Float64Array.of(0, 0),
});
const WINDOW: TrackWindow = {
  tracks: [track('a', 0, 100)],
  startSimTimeSeconds: 0,
  endSimTimeSeconds: 100,
  chunkIndexes: [1],
};
const EMPTY_WINDOW: TrackWindow = { ...WINDOW, tracks: [track('a', 50, 100)] };
/** A loader and a clock the test moves by hand. */
function fakes() {
  const state = {
    window: WINDOW as TrackWindow | null,
    ready: true,
    failure: null as unknown,
    time: 10,
  };
  const loaderListeners = new Set<() => void>();
  const clockListeners = new Set<() => void>();
  const loader = {
    window: () => state.window,
    status: () => ({ requiredReady: state.ready, waitingChunkIndex: state.ready ? null : 2 }),
    failure: () => state.failure,
    onChange: (fn: () => void) => {
      loaderListeners.add(fn);
      return () => loaderListeners.delete(fn);
    },
  } as unknown as ChunkLoader;
  const clock = {
    snapshot: () => ({ timeSeconds: state.time }) as never,
    subscribe: (fn: () => void) => {
      clockListeners.add(fn);
      return () => {
        clockListeners.delete(fn);
      };
    },
  } as unknown as VehicleDataIndicatorProps['clock'];
  return {
    state,
    loader,
    clock,
    seek: (t: number): void => {
      state.time = t;
      act(() => {
        for (const fn of [...clockListeners]) fn();
      });
    },
    changed: (): void => {
      act(() => {
        for (const fn of [...loaderListeners]) fn();
      });
    },
  };
}
function mount(
  f: ReturnType<typeof fakes>,
  over: Partial<VehicleDataIndicatorProps> = {},
  locale: Locale = 'en-US',
) {
  const ui = (p: Partial<VehicleDataIndicatorProps>): ReactElement => (
    <I18nProvider
      environment={{
        storage: null,
        languages: [locale],
        document: { documentElement: document.documentElement },
      }}
    >
      <VehicleDataIndicator
        loader={f.loader}
        loaderVersion={0}
        chunkCount={3}
        clock={f.clock}
        active
        overlayVisible={false}
        {...over}
        {...p}
      />
    </I18nProvider>
  );
  const view = render(ui({}));
  return {
    ...view,
    update: (p: Partial<VehicleDataIndicatorProps>) => {
      view.rerender(ui(p));
    },
  };
}
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const pill = (): HTMLElement | null => screen.queryByTestId('vehicle-loading-pill');
describe('vehicle data indicator (29.1)', () => {
  it('shows nothing while the vehicles are ready', () => {
    mount(fakes());
    advance(2000);
    expect(pill()).toBeNull();
    expect(screen.queryByTestId('vehicle-empty-hint')).toBeNull();
  });
  it('has a polite status region that is always mounted', () => {
    mount(fakes());
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
  });
  it('shows the pill only after the delay, inside the status region', () => {
    const f = fakes();
    f.state.ready = false;
    mount(f);
    advance(VEHICLE_LOADING_DELAY_MS - 1);
    expect(pill()).toBeNull();
    advance(1);
    expect(pill()).not.toBeNull();
    expect(screen.getByRole('status').contains(pill())).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Loading vehicles…');
  });
  it('never flashes for a load that finishes inside the delay, and hides once ready', () => {
    const f = fakes();
    f.state.ready = false;
    mount(f);
    advance(200);
    f.state.ready = true;
    f.changed();
    advance(1000);
    expect(pill()).toBeNull();
    f.state.ready = false;
    f.changed();
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()).not.toBeNull();
    f.state.ready = true;
    f.changed();
    expect(pill()).toBeNull();
  });
  it('shows the pill after a seek into a chunk that is not decoded, not an empty road', () => {
    const f = fakes();
    mount(f);
    advance(1000);
    // Seek to 250 s: the loader has not decoded the chunk, and its window ends at 100 s.
    f.state.ready = false;
    f.seek(250);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()).not.toBeNull();
    expect(screen.queryByTestId('vehicle-empty-hint')).toBeNull();
  });
  it('reads the status again on a restart to zero, and when the window does not cover the time', () => {
    const f = fakes();
    f.state.time = 100;
    mount(f);
    f.state.window = {
      ...WINDOW,
      startSimTimeSeconds: 50,
      endSimTimeSeconds: 150,
      chunkIndexes: [2],
    };
    f.seek(0);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()).not.toBeNull();
  });
  it('says there are no vehicles when the data is loaded and the count is zero', () => {
    const f = fakes();
    f.state.window = EMPTY_WINDOW;
    mount(f);
    expect(screen.getByTestId('vehicle-empty-hint').textContent).toBe('No vehicles at this time');
    expect(pill()).toBeNull();
    f.seek(70);
    expect(screen.queryByTestId('vehicle-empty-hint')).toBeNull();
  });
  it('shows nothing on a failure: the replay failure path owns it', () => {
    const f = fakes();
    f.state.failure = { kind: 'replay' };
    f.state.ready = false;
    mount(f);
    advance(2000);
    expect(pill()).toBeNull();
    expect(screen.queryByTestId('vehicle-empty-hint')).toBeNull();
  });
  it('is not shown together with the Loading_Overlay, and shows once it is gone', () => {
    const f = fakes();
    f.state.ready = false;
    const m = mount(f, { overlayVisible: true });
    advance(2000);
    expect(pill()).toBeNull();
    m.update({ overlayVisible: false });
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()).not.toBeNull();
    m.update({ overlayVisible: true });
    expect(pill()).toBeNull();
  });
  it('shows nothing when inactive (LIVE, no run); a replay without a loader yet is loading', () => {
    const f = fakes();
    f.state.ready = false;
    const m = mount(f, { active: false });
    advance(2000);
    expect(pill()).toBeNull();
    m.update({ active: true, loader: null });
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()).not.toBeNull();
  });
  it('draws the heartbeat icon as decoration; the text is the signal', () => {
    const f = fakes();
    f.state.ready = false;
    mount(f);
    advance(VEHICLE_LOADING_DELAY_MS);
    const icon = pill()?.querySelector('[data-in-progress]');
    expect(icon).not.toBeNull();
    expect(icon?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(pill()?.textContent).toBe('Loading vehicles…');
  });
  it('says why no vehicle is drawn when the Road_Guard hid every active one', () => {
    const f = fakes();
    const frame = { total: 0, hidden: 4 };
    mount(f, { frame: () => frame });
    expect(screen.getByTestId('vehicle-hidden-hint').textContent).toBe(
      'Vehicles hidden: off-road or broken trajectory',
    );
    expect(pill()).toBeNull();
  });
  it('does not claim a hidden fleet while some vehicles are drawn', () => {
    const f = fakes();
    mount(f, { frame: () => ({ total: 3, hidden: 4 }) });
    expect(screen.queryByTestId('vehicle-hidden-hint')).toBeNull();
  });
  it('shows the road network loading, then nothing once it is built', () => {
    const f = fakes();
    const m = mount(f, { guardLoading: true });
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()).not.toBeNull();
    m.update({ guardLoading: false });
    expect(pill()).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('');
  });
  it('speaks Spanish in es-MX', () => {
    const f = fakes();
    f.state.ready = false;
    mount(f, {}, 'es-MX');
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(screen.getByRole('status').textContent).toBe('Cargando vehículos…');
    expect(OVERLAY_CATALOG_ES['ui.vehicles.empty']).toBe('No hay vehículos en este momento');
    expect(OVERLAY_CATALOG_EN['ui.vehicles.empty']).toBe('No vehicles at this time');
  });
});

describe('scene loading chip', () => {
  /** A map double whose `loaded()` and events the test drives. */
  function fakeMap() {
    const handlers = new Map<string, Set<() => void>>();
    const state = { loaded: false };
    const map = {
      loaded: () => state.loaded,
      on: (e: string, fn: () => void) => {
        handlers.set(e, (handlers.get(e) ?? new Set()).add(fn));
      },
      off: (e: string, fn: () => void) => {
        handlers.get(e)?.delete(fn);
      },
    };
    return {
      map: map as unknown as NonNullable<VehicleDataIndicatorProps['map']>,
      state,
      emit: (e: string): void => {
        act(() => {
          for (const fn of [...(handlers.get(e) ?? [])]) fn();
        });
      },
      listeners: (): number => [...handlers.values()].reduce((n, set) => n + set.size, 0),
    };
  }
  const sceneChip = (): HTMLElement | null => screen.queryByTestId('scene-loading-pill');
  it('shows after the delay while the map loads, and hides at idle', () => {
    const f = fakes();
    const m = fakeMap();
    mount(f, { map: m.map });
    advance(VEHICLE_LOADING_DELAY_MS - 1);
    expect(sceneChip()).toBeNull();
    advance(1);
    expect(sceneChip()?.textContent).toBe('Loading the 3D scene…');
    expect(screen.getByRole('status').contains(sceneChip())).toBe(true);
    m.state.loaded = true;
    m.emit('idle');
    expect(sceneChip()).toBeNull();
  });
  it('never flashes for a map that settles inside the delay', () => {
    const f = fakes();
    const m = fakeMap();
    mount(f, { map: m.map });
    advance(100);
    m.state.loaded = true;
    m.emit('sourcedata');
    advance(2000);
    expect(sceneChip()).toBeNull();
    m.state.loaded = false;
    m.emit('dataloading');
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(sceneChip()).not.toBeNull();
  });
  it('is loading while the Map_Provider has not reported the map ready, even with no map yet', () => {
    const f = fakes();
    const view = mount(f, { mapLoading: true });
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(sceneChip()?.textContent).toBe('Loading the 3D scene…');
    view.update({ mapLoading: false });
    expect(sceneChip()).toBeNull();
  });
  it('is Spanish in es-MX and stops listening on unmount', () => {
    const f = fakes();
    const m = fakeMap();
    const view = mount(f, { map: m.map }, 'es-MX');
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(sceneChip()?.textContent).toBe('Cargando la escena 3D…');
    view.unmount();
    expect(m.listeners()).toBe(0);
  });
  it('announces on transitions only: scene, vehicles, then silence', () => {
    const f = fakes();
    f.state.ready = false;
    const m = fakeMap();
    mount(f, { map: m.map });
    const region = screen.getByRole('status');
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(region.textContent).toBe('Loading the 3D scene…');
    m.state.loaded = true;
    m.emit('idle');
    expect(region.textContent).toBe('Loading vehicles…');
    f.state.ready = true;
    f.changed();
    expect(region.textContent).toBe('');
  });
});

describe('centered traffic loading card, fed by the chip (the 3D view wiring)', () => {
  /** The chip and the card as PlaybackView3D composes them: one decision, two places. */
  function Composed(
    p: Partial<VehicleDataIndicatorProps> & {
      f: ReturnType<typeof fakes>;
      progress?: ChunkProgress | null;
      reducedMotion?: boolean;
    },
  ): ReactElement {
    const [traffic, setTraffic] = useState<TrafficLoading>('none');
    const { f, progress = null, reducedMotion = false, ...rest } = p;
    return (
      <I18nProvider
        environment={{
          storage: null,
          languages: ['en-US'],
          document: { documentElement: document.documentElement },
        }}
      >
        <VehicleDataIndicator
          loader={f.loader}
          loaderVersion={0}
          chunkCount={3}
          clock={f.clock}
          active
          overlayVisible={false}
          onTrafficLoading={setTraffic}
          {...rest}
        />
        <TrafficLoadingCard state={traffic} progress={progress} reducedMotion={reducedMotion} />
      </I18nProvider>
    );
  }
  const cardEl = (): HTMLElement | null => screen.queryByTestId('traffic-loading-card');

  it('shows while the trajectories load and nothing is drawn, instead of the chip text', () => {
    const f = fakes();
    f.state.ready = false;
    const frame = { total: 0, hidden: 0 };
    render(
      <Composed
        f={f}
        frame={() => frame}
        progress={{ loadedBytes: 1_200_000, totalBytes: 3_400_000 }}
      />,
    );
    advance(VEHICLE_LOADING_DELAY_MS - 1);
    expect(cardEl()).toBeNull();
    advance(1);
    expect(cardEl()?.dataset['state']).toBe('trajectories');
    expect(cardEl()?.textContent).toContain('Loading simulated traffic…');
    expect(cardEl()?.textContent).toContain('1.2 of 3.4 MB of trajectories downloaded');
    expect(cardEl()?.textContent).toContain('Simulated vehicles over synthetic demand');
    // The chip does not say the same thing at the same time.
    expect(pill()).toBeNull();
    expect(screen.getByTestId('vehicle-data-status').textContent).toBe('');
  });

  it('disappears once the first vehicles are drawn', () => {
    const f = fakes();
    f.state.ready = false;
    const frame = { total: 0, hidden: 0 };
    render(<Composed f={f} frame={() => ({ ...frame })} />);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(cardEl()).not.toBeNull();
    // The layer drew its first vehicles (read on the status poll): the card goes at once.
    frame.total = 5;
    advance(250);
    expect(cardEl()).toBeNull();
    // And when the chunk is decoded, the vehicles are drawable: no card either.
    frame.total = 0;
    f.state.ready = true;
    f.changed();
    advance(250);
    expect(cardEl()).toBeNull();
    expect(screen.getByTestId('traffic-loading').getAttribute('role')).toBe('status');
  });

  it('gives way to the failure path: no card and no chip after a failed load', () => {
    const f = fakes();
    f.state.ready = false;
    render(<Composed f={f} />);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(cardEl()).not.toBeNull();
    f.state.failure = { kind: 'replay', category: 'PLAYBACK_CHUNK_FETCH_FAILED' };
    f.changed();
    expect(cardEl()).toBeNull();
    expect(pill()).toBeNull();
  });

  it('is not shown while the Loading_Overlay owns the first load, nor in LIVE', () => {
    const f = fakes();
    f.state.ready = false;
    render(<Composed f={f} overlayVisible />);
    advance(2000);
    expect(cardEl()).toBeNull();
    cleanup();
    render(<Composed f={f} active={false} />);
    advance(2000);
    expect(cardEl()).toBeNull();
  });

  it('says the road network is being prepared when only the Road_Guard index is missing', () => {
    const f = fakes();
    render(<Composed f={f} guardLoading />);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(cardEl()?.dataset['state']).toBe('roads');
    expect(cardEl()?.textContent).toContain('Preparing the road network for the vehicles…');
  });

  it('without an onTrafficLoading consumer (2D chip) the chip keeps its own loading text', () => {
    const f = fakes();
    f.state.ready = false;
    mount(f);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(pill()?.textContent).toBe('Loading vehicles…');
  });
});
