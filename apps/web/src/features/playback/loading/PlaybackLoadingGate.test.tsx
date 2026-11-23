// Loading_Overlay gate and dialog (Requirement 26; Validates: Requirements 26.1 to 26.12).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { flavourIndexAt, flavourOrder } from '@simtj/playback';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as announceModule from '../../../shared/a11y/announce';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { FLAVOUR_KEYS } from './flavour-keys';
import { PlaybackLoadingGate, type PlaybackLoadingGateProps } from './PlaybackLoadingGate';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const baseProps = (over: Partial<PlaybackLoadingGateProps> = {}): PlaybackLoadingGateProps => ({
  runId: 'run-0001',
  replayActive: true,
  loaderStarted: true,
  chunkReady: false,
  chunkBytes: { loadedBytes: 500_000, totalBytes: 1_000_000 },
  vehicleModels: { status: 'loading', loaded: 0, failed: 0, loadedBytes: 1_000_000 },
  people: null,
  pedestrianModels: null,
  reducedMotion: false,
  clock: null,
  restoreFocus: () => undefined,
  onModelsFailed: () => undefined,
  ...over,
});

function renderGate(props: PlaybackLoadingGateProps, locale: Locale = 'en-US') {
  const ui = (p: PlaybackLoadingGateProps): ReactElement => (
    <I18nProvider
      environment={{
        storage: null,
        languages: [locale],
        document: { documentElement: document.documentElement },
      }}
    >
      <div className="relative">
        <PlaybackLoadingGate {...p} />
      </div>
    </I18nProvider>
  );
  const view = render(ui(props));
  return {
    ...view,
    update: (next: PlaybackLoadingGateProps) => {
      view.rerender(ui(next));
    },
  };
}

const overlay = (): HTMLElement | null => screen.queryByTestId('loading-overlay');

describe('gate (26.1)', () => {
  it('covers the map until the chunk is decoded and the vehicle models finished, then opens', () => {
    const setHeld = vi.fn();
    const clock = { setHeld };
    const { update } = renderGate(baseProps({ clock }));
    expect(overlay()).not.toBeNull();
    expect(setHeld).toHaveBeenLastCalledWith(true);

    // Chunk decoded, models still loading: still covered.
    update(baseProps({ clock, chunkReady: true }));
    expect(overlay()).not.toBeNull();

    // Models done too: open, and the clock is released.
    update(
      baseProps({
        clock,
        chunkReady: true,
        vehicleModels: { status: 'ready', loaded: 3, failed: 0 },
      }),
    );
    expect(overlay()).toBeNull();
    expect(setHeld).toHaveBeenLastCalledWith(false);
  });

  it('stays covered when the models are done but the first chunk is not', () => {
    renderGate(
      baseProps({ vehicleModels: { status: 'ready', loaded: 3, failed: 0 }, chunkReady: false }),
    );
    expect(overlay()).not.toBeNull();
  });

  it('does not reopen when a seek needs another chunk (the chunk step is latched)', () => {
    const ready = baseProps({
      chunkReady: true,
      vehicleModels: { status: 'ready', loaded: 3, failed: 0 },
    });
    const { update } = renderGate(ready);
    expect(overlay()).toBeNull();
    update({ ...ready, chunkReady: false, chunkBytes: { loadedBytes: 1, totalBytes: 10 } });
    expect(overlay()).toBeNull();
  });

  it('LIVE is not gated by vehicle models: nothing is shown and the clock is not held', () => {
    const setHeld = vi.fn();
    renderGate(baseProps({ replayActive: false, vehicleModels: null, clock: { setHeld } }));
    expect(overlay()).toBeNull();
    expect(setHeld).not.toHaveBeenCalledWith(true);
  });

  it('a failed replay (not active any more) closes the dialog and leaves the error to the view', () => {
    const { update } = renderGate(baseProps());
    expect(overlay()).not.toBeNull();
    update(baseProps({ replayActive: false }));
    expect(overlay()).toBeNull();
  });

  it('the people toggle shows the compact dialog until the people subset and the dog are loaded', () => {
    const done = baseProps({
      chunkReady: true,
      vehicleModels: { status: 'ready', loaded: 3, failed: 0 },
    });
    const { update } = renderGate(done);
    expect(overlay()).toBeNull();
    const people = { files: [{ file: 'mpfb-p01-girl-4.glb' }], withDog: true };
    update({ ...done, people, pedestrianModels: null });
    expect(overlay()?.getAttribute('data-compact')).toBe('true');
    expect(screen.getByText('People and pets')).toBeTruthy();
    expect(screen.queryByText('Replay data')).toBeNull();
    update({
      ...done,
      people,
      pedestrianModels: { status: 'loading', loaded: 0, failed: 0, loadedBytes: 100_000 },
    });
    expect(overlay()).not.toBeNull();
    update({ ...done, people, pedestrianModels: { status: 'ready', loaded: 2, failed: 0 } });
    expect(overlay()).toBeNull();
  });
});

describe('truthful progress (26.2)', () => {
  it('shows real bytes, a determinate bar below 100% and the four step states', () => {
    renderGate(baseProps());
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    const now = Number(bar.getAttribute('aria-valuenow'));
    expect(now).toBeGreaterThan(0);
    expect(now).toBeLessThan(100);
    expect(bar.getAttribute('aria-valuetext')).toBe(`${String(now)}% loaded`);
    const replay = within(screen.getByText('Replay data').closest('li') as HTMLElement);
    expect(replay.getByText(/In progress · 0\.5 of 1\.0 MB/)).toBeTruthy();
    expect(
      (screen.getByText('Vehicles').closest('li') as HTMLElement).getAttribute('data-status'),
    ).toBe('active');
  });

  it('is indeterminate (no value) while a step has no known total', () => {
    renderGate(baseProps({ chunkBytes: { loadedBytes: 0, totalBytes: null } }));
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBeNull();
    expect(bar.getAttribute('aria-valuetext')).toBe('Loading, size not known yet');
  });

  it('marks a pending step as pending and a done step as done', () => {
    renderGate(
      baseProps({
        loaderStarted: false,
        chunkBytes: null,
        vehicleModels: { status: 'ready', loaded: 3, failed: 0 },
      }),
    );
    const status = (name: string): string | null =>
      (screen.getByText(name).closest('li') as HTMLElement).getAttribute('data-status');
    expect(status('Replay data')).toBe('pending');
    expect(status('Vehicles')).toBe('done');
  });
});

describe('failure (26.7)', () => {
  it('closes the dialog, keeps the boxes, and shows one non-blocking message and one announcement', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const onModelsFailed = vi.fn();
    const covered = baseProps({ chunkReady: true, onModelsFailed });
    const { update } = renderGate(covered);
    spy.mockClear();
    update({
      ...covered,
      vehicleModels: { status: 'fallback', loaded: 0, failed: 4 },
    });
    expect(overlay()).toBeNull();
    expect(onModelsFailed).toHaveBeenCalledTimes(1);
    expect(onModelsFailed).toHaveBeenCalledWith(
      '3D models could not be loaded. Showing simple shapes.',
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe('3D models could not be loaded. Showing simple shapes.');
  });

  it('a failure that arrives after "Show now" is announced once', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const onModelsFailed = vi.fn();
    const loading = baseProps({ onModelsFailed });
    const { update } = renderGate(loading);
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    fireEvent.click(screen.getByTestId('loading-skip'));
    expect(overlay()).toBeNull();
    spy.mockClear();
    update({ ...loading, vehicleModels: { status: 'fallback', loaded: 0, failed: -1 } });
    update({ ...loading, vehicleModels: { status: 'fallback', loaded: 0, failed: -1 } });
    expect(onModelsFailed).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('"Show now" (26.8)', () => {
  it('appears after 8 s, dismisses the dialog, releases the clock and gives focus back', () => {
    const setHeld = vi.fn();
    const restoreFocus = vi.fn();
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    renderGate(baseProps({ clock: { setHeld }, restoreFocus }));
    expect(screen.queryByTestId('loading-skip')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(7999);
    });
    expect(screen.queryByTestId('loading-skip')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    const skip = screen.getByRole('button', { name: 'Show now' });
    skip.focus();
    fireEvent.focus(skip);
    fireEvent.click(skip);
    expect(overlay()).toBeNull();
    expect(setHeld).toHaveBeenLastCalledWith(false);
    expect(restoreFocus).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith('Anything still loading appears when it is ready.');
  });
});

const shellText = (c: { playback: object }, key: string): string =>
  (c.playback as Record<string, string>)[key.slice('playback.'.length)] as string;

describe('flavour lines (26.3)', () => {
  it('rotates every 2.5 s in the order seeded by the run id, without announcing', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    renderGate(baseProps());
    const order = flavourOrder('run-0001', FLAVOUR_KEYS.length);
    const text = (tick: number): string =>
      shellText(enUS, FLAVOUR_KEYS[flavourIndexAt(order, tick)] as string);
    expect(screen.getByTestId('loading-flavour').textContent).toBe(text(0));
    act(() => {
      vi.advanceTimersByTime(2499);
    });
    expect(screen.getByTestId('loading-flavour').textContent).toBe(text(0));
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('loading-flavour').textContent).toBe(text(1));
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByTestId('loading-flavour').textContent).toBe(text(2));
    // One announcement at the start; none for the lines.
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe('Loading the 3D replay.');
  });

  it('keeps 12 to 16 lines and none claims anything about real data', () => {
    expect(FLAVOUR_KEYS.length).toBeGreaterThanOrEqual(12);
    expect(FLAVOUR_KEYS.length).toBeLessThanOrEqual(16);
    for (const key of FLAVOUR_KEYS) {
      for (const text of [shellText(enUS, key), shellText(esMX, key)]) {
        expect(text, key).not.toMatch(
          /\b(real|observed|actual|live|traffic data|datos|reales|observad)/i,
        );
        expect(text.length, key).toBeLessThanOrEqual(60);
      }
    }
  });

  it('shows the title and the simulated-replay subline', () => {
    renderGate(baseProps());
    expect(screen.getByText('SimTJ City')).toBeTruthy();
    expect(screen.getByTestId('loading-subline').textContent).toBe('Simulated traffic · Replay');
  });
});

describe('reduced motion (26.3)', () => {
  it('shows a static indicator and still changes the line, with no animation classes', () => {
    renderGate(baseProps({ reducedMotion: true }));
    expect(overlay()?.getAttribute('data-reduced-motion')).toBe('true');
    const spinners = screen.getAllByTestId('loading-spinner');
    for (const s of spinners) {
      expect(s.getAttribute('data-animated')).toBe('false');
      expect(s.getAttribute('class')).not.toMatch(/animate-spin/);
    }
    const before = screen.getByTestId('loading-flavour').textContent;
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByTestId('loading-flavour').textContent).not.toBe(before);
    expect(overlay()?.innerHTML).not.toMatch(/animate-(spin|pulse)|transition/);
  });

  it('animates the indicator when motion is allowed', () => {
    renderGate(baseProps({ reducedMotion: false }));
    expect(screen.getAllByTestId('loading-spinner')[0]?.getAttribute('class')).toMatch(
      /motion-safe:animate-spin/,
    );
  });
});

describe('accessibility (26.9)', () => {
  it('is a non-modal dialog named by its heading, with no focus trap, and announces start and end once', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const loading = baseProps();
    const { update } = renderGate(loading);
    const dialog = screen.getByRole('dialog', { name: 'Loading the 3D replay' });
    expect(dialog.getAttribute('aria-modal')).toBe('false');
    // Outside content stays reachable: the overlay does not move or trap focus.
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    outside.remove();
    update({
      ...loading,
      chunkReady: true,
      vehicleModels: { status: 'ready', loaded: 3, failed: 0 },
    });
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      'Loading the 3D replay.',
      'The 3D replay is ready.',
    ]);
  });

  it('renders every string in es-MX', () => {
    renderGate(baseProps(), 'es-MX');
    expect(screen.getByRole('dialog', { name: 'Cargando la repetición en 3D' })).toBeTruthy();
    expect(screen.getByTestId('loading-subline').textContent).toBe('Tráfico simulado · Repetición');
    expect(screen.getByText('Datos de la repetición')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toMatch(/% cargado$/);
  });
});
