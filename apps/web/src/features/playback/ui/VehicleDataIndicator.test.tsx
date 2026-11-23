// The vehicle data pill and the empty hint (Requirement 29.1): delay, role, text in both locales,
// seek into an unloaded chunk, and never together with the Loading_Overlay.
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackWindow } from '@simtj/playback';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { ChunkLoader } from '../chunks/chunk-loader';
import { OVERLAY_CATALOG_EN, OVERLAY_CATALOG_ES } from './overlay-catalog';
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
        reducedMotion={false}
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
  it('shows nothing when inactive (LIVE, no run) and without a loader', () => {
    const f = fakes();
    f.state.ready = false;
    const m = mount(f, { active: false });
    advance(2000);
    expect(pill()).toBeNull();
    m.update({ active: true, loader: null });
    advance(2000);
    expect(pill()).toBeNull();
  });
  it('uses a static spinner under Reduced_Motion and an animated one otherwise', () => {
    const f = fakes();
    f.state.ready = false;
    const m = mount(f);
    advance(VEHICLE_LOADING_DELAY_MS);
    expect(screen.getByTestId('vehicle-loading-spinner').getAttribute('data-animated')).toBe(
      'true',
    );
    m.update({ reducedMotion: true });
    expect(screen.getByTestId('vehicle-loading-spinner').getAttribute('data-animated')).toBe(
      'false',
    );
    expect(screen.getByTestId('vehicle-loading-spinner').getAttribute('class')).not.toMatch(
      /animate-spin/,
    );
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
