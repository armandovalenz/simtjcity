// Vehicle card (Requirements 27.7 to 27.11), over a fake controller and a fake map host.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LngLat } from '@simtj/playback';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { CameraController, SelectedVehicleInfo } from '../camera/camera-controller';
import { VehicleCard, type CardAnchorHost } from './VehicleCard';
import { SelectionCard } from './SelectionCard';

afterEach(cleanup);

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

function info(over: Partial<SelectedVehicleInfo> = {}): SelectedVehicleInfo {
  return {
    vehicleId: 'veh-7',
    vehicleKey: 'passenger',
    vehicleType: 'passenger',
    cardState: 'selected',
    speedMps: 10,
    position: [-117.02, 32.52],
    headingDeg: 90,
    road: { kind: 'edge', id: 'e1', name: 'Avenida Test', distanceMeters: 4 },
    following: false,
    ...over,
  };
}

/** A controller that holds a mutable info and the calls the card makes. */
function fakeController(initial: SelectedVehicleInfo | null) {
  let current = initial;
  let version = 0;
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  const set = (next: SelectedVehicleInfo | null): void => {
    current = next;
    version += 1;
    for (const fn of listeners) fn();
  };
  const controller = {
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    version: () => version,
    selectedInfo: () => current,
    selectedPosition: () =>
      current?.position == null
        ? null
        : { position: current.position, headingDeg: 90, vehicleType: current.vehicleType },
    selection: () => ({
      vehicleId: current?.vehicleId ?? null,
      present: true,
      lostWhileFollowing: false,
    }),
    state: () => ({ mode: 'free', resumeVehicleId: null }) as const,
    startFollow: vi.fn((id: string) => {
      calls.push(`startFollow:${id}`);
      if (current !== null) set({ ...current, following: true, cardState: 'following' });
    }),
    stopFollow: vi.fn(() => {
      calls.push('stopFollow');
      if (current !== null) set({ ...current, following: false, cardState: 'selected' });
    }),
    focusSelected: vi.fn(() => {
      calls.push('focus');
    }),
    clearSelection: vi.fn(() => {
      calls.push('clear');
      set(null);
    }),
    hasVisibleVehicle: () => true,
    startFollowNearest: vi.fn(),
  };
  return { controller: controller as unknown as CameraController, calls, set, raw: controller };
}

function fakeHost(
  over: {
    x?: number;
    y?: number;
    reduced?: boolean;
    insets?: { left: number; top: number; right: number; bottom: number };
  } = {},
) {
  const frame = { fn: null as null | (() => void) };
  let now = 1000;
  const project = vi.fn((p: LngLat) => ({ x: over.x ?? 300, y: over.y ?? 200, p }));
  const host: CardAnchorHost = {
    project: (p) => project(p),
    onFrame: (fn) => {
      frame.fn = fn;
      return () => {
        frame.fn = null;
      };
    },
    rect: () => ({ left: 0, top: 0, w: 1000, h: 700 }),
    ...(over.insets === undefined ? {} : { insets: () => over.insets as never }),
    nowMs: () => now,
    reducedMotion: () => over.reduced ?? false,
  };
  return {
    host,
    project,
    tick: (advanceMs: number): void => {
      now += advanceMs;
      act(() => {
        frame.fn?.();
      });
    },
    isSubscribed: () => frame.fn !== null,
  };
}

function mount(
  controller: CameraController,
  host: CardAnchorHost | null,
  o: { locale?: Locale; modality?: 'keyboard' | 'pointer'; onClosed?: () => void } = {},
) {
  const modality = { current: o.modality ?? ('pointer' as const) };
  return render(
    <I18nProvider environment={env(o.locale ?? 'en-US')}>
      <div data-testid="notices" style={{ position: 'relative' }}>
        <VehicleCard
          controller={controller}
          host={host}
          modality={modality}
          onClosed={o.onClosed ?? (() => undefined)}
        />
      </div>
    </I18nProvider>,
  );
}

const card = (): HTMLElement => screen.getByTestId('vehicle-card');

describe('VehicleCard: content (27.7)', () => {
  it('shows the header, id, type, speed in m/s and km/h and the nearest road, and no destination', () => {
    const { controller } = fakeController(info());
    mount(controller, null);
    const c = within(screen.getByRole('dialog', { name: 'Selected vehicle' }));
    expect(c.getByRole('heading', { name: 'Selected vehicle' })).toBeTruthy();
    expect(c.getByText('#veh-7')).toBeTruthy();
    expect(c.getByText('Car')).toBeTruthy();
    expect(c.getByText('10 m/s (36 km/h)')).toBeTruthy();
    expect(c.getByText('Nearest road')).toBeTruthy();
    expect(c.getByText('Avenida Test')).toBeTruthy();
    expect(c.getByText('Simulated values, not observed.')).toBeTruthy();
    expect(card().textContent).not.toMatch(/destination|destino/i);
    expect(c.queryByTestId('vehicle-card-following')).toBeNull();
    expect(card().querySelector('[data-icon="car"]')).not.toBeNull();
  });

  it('uses the motorbike icon and type for a motorcycle', () => {
    const { controller } = fakeController(
      info({ vehicleKey: 'motorcycle', vehicleType: 'motorcycle' }),
    );
    mount(controller, null);
    expect(card().querySelector('[data-icon="motorbike"]')).not.toBeNull();
    expect(screen.getByText('Motorcycle')).toBeTruthy();
  });

  it('says "Unnamed road segment" with the edge id, "Off the mapped network", and when roads are missing', () => {
    const f = fakeController(
      info({ road: { kind: 'edge', id: 'e9', name: null, distanceMeters: 2 } }),
    );
    mount(f.controller, null);
    expect(screen.getByText('Unnamed road segment (Segment e9)')).toBeTruthy();
    act(() => {
      f.set(info({ road: { kind: 'offNetwork' } }));
    });
    expect(screen.getByText('Off the mapped network')).toBeTruthy();
    act(() => {
      f.set(info({ road: { kind: 'unavailable' } }));
    });
    expect(screen.getByText('Road data is not loaded')).toBeTruthy();
  });

  it('shows "Not in the scene at this time" and no live rows when the vehicle is absent (27.13)', () => {
    const { controller } = fakeController(
      info({ cardState: 'absent', position: null, headingDeg: null, road: null }),
    );
    mount(controller, null);
    expect(screen.getByTestId('vehicle-card-absent').textContent).toBe(
      'Not in the scene at this time',
    );
    expect(screen.queryByText('Nearest road')).toBeNull();
    expect(screen.queryByText('Speed')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Follow vehicle' }).disabled).toBe(
      true,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Focus' }).disabled).toBe(true);
  });

  it('renders nothing with no selection', () => {
    const { controller } = fakeController(null);
    mount(controller, null);
    expect(screen.queryByTestId('vehicle-card')).toBeNull();
  });
});

describe('VehicleCard: actions (27.9)', () => {
  it('Follow vehicle starts the follow, then the primary action becomes Stop following with the pill', () => {
    const f = fakeController(info());
    mount(f.controller, null);
    expect(screen.queryByRole('button', { name: 'Stop following' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Follow vehicle' }));
    expect(f.calls).toEqual(['startFollow:veh-7']);
    expect(screen.getByTestId('vehicle-card-following').textContent).toBe('Following');
    expect(screen.queryByRole('button', { name: 'Follow vehicle' })).toBeNull();
    // Focus has nothing to do while the camera already follows.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Focus' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Stop following' }));
    expect(f.calls).toEqual(['startFollow:veh-7', 'stopFollow']);
    expect(screen.queryByTestId('vehicle-card-following')).toBeNull();
    expect(screen.getByRole('button', { name: 'Follow vehicle' })).toBeTruthy();
  });

  it('Focus centres once without following', () => {
    const f = fakeController(info());
    mount(f.controller, null);
    fireEvent.click(screen.getByRole('button', { name: 'Focus' }));
    expect(f.calls).toEqual(['focus']);
    expect(screen.queryByTestId('vehicle-card-following')).toBeNull();
  });

  it('Close clears the selection and hands focus back; Escape does the same (27.4, 27.11)', () => {
    const closed = vi.fn();
    const f = fakeController(info());
    mount(f.controller, null, { onClosed: closed });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(f.calls).toEqual(['clear']);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('vehicle-card')).toBeNull();

    const g = fakeController(info());
    mount(g.controller, null, { onClosed: closed });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Focus' }), { key: 'Escape' });
    expect(g.calls).toEqual(['clear']);
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('is es-MX complete: no raw keys, the same actions', () => {
    const { controller } = fakeController(info());
    mount(controller, null, { locale: 'es-MX' });
    expect(screen.getByRole('dialog', { name: 'Vehículo seleccionado' })).toBeTruthy();
    for (const name of ['Seguir vehículo', 'Enfocar', 'Cerrar']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(card().textContent).not.toMatch(/ui\.|playback\./);
    expect(screen.getByText('10 m/s (36 km/h)')).toBeTruthy();
  });
});

describe('VehicleCard: focus (27.11)', () => {
  it('moves focus into the card after a keyboard selection, and not after a pointer one', () => {
    const keyboard = fakeController(null);
    const r = mount(keyboard.controller, null, { modality: 'keyboard' });
    act(() => {
      keyboard.set(info());
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Follow vehicle' }));
    r.unmount();

    const pointer = fakeController(null);
    mount(pointer.controller, null, { modality: 'pointer' });
    const before = document.activeElement;
    act(() => {
      pointer.set(info());
    });
    expect(document.activeElement).toBe(before);
    expect(card().contains(document.activeElement)).toBe(false);
  });

  it('does not take focus again when only the following state changes', () => {
    const f = fakeController(info());
    mount(f.controller, null, { modality: 'keyboard' });
    (document.activeElement as HTMLElement).blur();
    act(() => {
      f.set(info({ following: true, cardState: 'following' }));
    });
    expect(card().contains(document.activeElement)).toBe(false);
  });
});

describe('VehicleCard: keeps clear of the player bar and open panels (29.3)', () => {
  it('stays above a bottom bar that covers the vehicle row, and beside open side panels', () => {
    const f = fakeController(info());
    const open = fakeHost({ x: 300, y: 650 });
    const { unmount } = mount(f.controller, open.host);
    const free = Number.parseFloat(card().style.getPropertyValue('--card-y'));
    expect(free).toBeGreaterThan(592);
    unmount();
    const bar = fakeHost({ x: 300, y: 650, insets: { left: 0, top: 0, right: 0, bottom: 100 } });
    mount(f.controller, bar.host);
    expect(card().dataset['docked']).toBe('false');
    // The jsdom card has no height: its bottom edge is at most the top of the bar minus the margin.
    expect(Number.parseFloat(card().style.getPropertyValue('--card-y'))).toBeLessThanOrEqual(592);
  });
  it('docks when the insets leave no room for the card', () => {
    const f = fakeController(info());
    const h = fakeHost({ x: 300, y: 200, insets: { left: 0, top: 0, right: 0, bottom: 800 } });
    mount(f.controller, h.host);
    expect(card().dataset['docked']).toBe('true');
  });
});
describe('VehicleCard: placement and CSP (27.10)', () => {
  it('floats beside the vehicle with CSS custom properties, not a style attribute or a <style>', () => {
    const f = fakeController(info());
    const h = fakeHost({ x: 300, y: 200 });
    const styles = document.querySelectorAll('style').length;
    mount(f.controller, h.host);
    // The first update ran on mount: the vehicle is on screen, so the card floats.
    expect(card().dataset['docked']).toBe('false');
    const x = card().style.getPropertyValue('--card-x');
    const y = card().style.getPropertyValue('--card-y');
    expect(x).toMatch(/^[\d.-]+px$/);
    expect(y).toMatch(/^[\d.-]+px$/);
    // Beside the vehicle (to its right, since jsdom gives the card no size): x is past the vehicle.
    expect(Number.parseFloat(x)).toBeGreaterThan(300);
    // Only custom properties are written; the markup carries no style attribute text of its own.
    expect(card().getAttribute('style') ?? '').toMatch(/^(--card-[xy]:[^;]+;\s*){2}$/);
    expect(document.querySelectorAll('style').length).toBe(styles);
    expect(card().className).toContain('var(--card-x');
  });

  it('docks (in flow) when the vehicle is off screen, and floats again when it returns', () => {
    const f = fakeController(info());
    const pos = { x: 300, y: 200 };
    const h = fakeHost();
    h.project.mockImplementation((p) => ({ ...pos, p }));
    mount(f.controller, h.host);
    expect(card().dataset['docked']).toBe('false');
    pos.x = -500;
    h.tick(16);
    expect(card().dataset['docked']).toBe('true');
    expect(card().style.getPropertyValue('--card-x')).toBe('');
    pos.x = 400;
    h.tick(16);
    expect(card().dataset['docked']).toBe('false');
  });

  it('docks when the vehicle is not in the scene (no position)', () => {
    const f = fakeController(
      info({ cardState: 'absent', position: null, headingDeg: null, road: null }),
    );
    const h = fakeHost();
    mount(f.controller, h.host);
    expect(card().dataset['docked']).toBe('true');
  });

  it('smooths the move between frames, and jumps straight to it under Reduced_Motion', () => {
    const smooth = fakeController(info());
    const pos = { x: 300, y: 200 };
    const h = fakeHost();
    h.project.mockImplementation((p) => ({ ...pos, p }));
    mount(smooth.controller, h.host);
    const first = Number.parseFloat(card().style.getPropertyValue('--card-x'));
    pos.x = 500;
    h.tick(16);
    const second = Number.parseFloat(card().style.getPropertyValue('--card-x'));
    // Moved toward the new target, not all the way (the target is 200 px further).
    expect(second).toBeGreaterThan(first);
    expect(second).toBeLessThan(first + 200);
    cleanup();

    const reduced = fakeController(info());
    const pos2 = { x: 300, y: 200 };
    const r = fakeHost({ reduced: true });
    r.project.mockImplementation((p) => ({ ...pos2, p }));
    mount(reduced.controller, r.host);
    const a = Number.parseFloat(card().style.getPropertyValue('--card-x'));
    pos2.x = 500;
    r.tick(16);
    expect(Number.parseFloat(card().style.getPropertyValue('--card-x'))).toBeCloseTo(a + 200, 1);
  });

  it('unsubscribes from the map frame event on unmount and clears its properties', () => {
    const f = fakeController(info());
    const h = fakeHost();
    const r = mount(f.controller, h.host);
    expect(h.isSubscribed()).toBe(true);
    r.unmount();
    expect(h.isSubscribed()).toBe(false);
  });

  it('refreshes the live text at most four times a second', () => {
    const f = fakeController(info({ speedMps: 5 }));
    const h = fakeHost();
    const spy = vi.spyOn(f.raw, 'selectedInfo');
    mount(f.controller, h.host);
    spy.mockClear();
    // Ten frames within 160 ms: the text is due at most once, and only after 250 ms.
    for (let i = 0; i < 10; i += 1) h.tick(16);
    const renders = spy.mock.calls.length;
    h.tick(120);
    // 280 ms after the mount update: exactly one more refresh.
    expect(spy.mock.calls.length).toBeGreaterThan(renders);
    expect(spy.mock.calls.length - renders).toBeLessThanOrEqual(2);
    expect(renders).toBeLessThanOrEqual(1);
  });
});

describe('SelectionCard: the road branch still works', () => {
  it('shows a selected road segment, and a selected vehicle takes the card', () => {
    const f = fakeController(null);
    const props = {
      controller: f.controller,
      edgeMetrics: null,
      onClearRoad: vi.fn(),
      onNotice: vi.fn(),
    };
    const { rerender } = render(
      <I18nProvider environment={env('en-US')}>
        <SelectionCard {...props} road={{ kind: 'edge', id: 'edge-1', name: null }} />
      </I18nProvider>,
    );
    const road = within(screen.getByTestId('selection-card'));
    expect(road.getByText('edge-1')).toBeTruthy();
    fireEvent.click(road.getByRole('button', { name: 'Dismiss selection' }));
    expect(props.onClearRoad).toHaveBeenCalled();
    act(() => {
      f.set(info());
    });
    rerender(
      <I18nProvider environment={env('en-US')}>
        <SelectionCard {...props} road={{ kind: 'edge', id: 'edge-1', name: null }} />
      </I18nProvider>,
    );
    expect(screen.queryByTestId('selection-card')).toBeNull();
    expect(screen.getByTestId('vehicle-card')).toBeTruthy();
  });
});
