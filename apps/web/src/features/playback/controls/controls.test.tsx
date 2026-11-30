import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createSimulationClock } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import * as announceModule from '../../../shared/a11y/announce';
import { keyToAction, type KeyLike } from './keymap';
import { PlaybackControls } from './PlaybackControls';
import { prefersReducedMotion, startPlaybackLoop } from './playback-loop';

const here = dirname(fileURLToPath(import.meta.url));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const key = (k: string, over: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...over,
});

describe('keyToAction', () => {
  it.each([
    [key(' '), { kind: 'togglePlay' }],
    [key('ArrowLeft'), { kind: 'step', dir: -1 }],
    [key('ArrowRight'), { kind: 'step', dir: 1 }],
    [key('ArrowLeft', { shiftKey: true }), { kind: 'seekBy', seconds: -30 }],
    [key('ArrowRight', { shiftKey: true }), { kind: 'seekBy', seconds: 30 }],
    [key('['), { kind: 'speed', dir: -1 }],
    [key(']'), { kind: 'speed', dir: 1 }],
    [key('a'), null],
  ])('%j gives %j', (input, expected) => {
    expect(keyToAction(input)).toEqual(expected);
  });

  it('returns null with Ctrl, Alt or Meta held', () => {
    for (const mod of ['ctrlKey', 'altKey', 'metaKey'] as const) {
      expect(keyToAction(key(' ', { [mod]: true }))).toBeNull();
      expect(keyToAction(key('ArrowRight', { [mod]: true }))).toBeNull();
    }
  });
});

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

function mount(language: Locale = 'en-US', waiting: number | null = null) {
  const clock = createSimulationClock({ durationSeconds: 120 });
  const ui = render(
    <I18nProvider environment={env(language)}>
      <PlaybackControls clock={clock} sampleIntervalSeconds={1} waitingChunkIndex={waiting} />
    </I18nProvider>,
  );
  return { clock, ...ui };
}

describe('PlaybackControls', () => {
  it('names the six controls in en-US (10.1)', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Step back' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Step forward' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Simulation time' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Playback speed' })).toBeTruthy();
  });

  it('names the controls in es-MX too', () => {
    mount('es-MX');
    expect(screen.getByRole('button', { name: 'Reproducir' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Tiempo de simulación' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Velocidad de reproducción' })).toBeTruthy();
  });

  it('marks the controls container so the Spín launcher lifts above it (both variants)', () => {
    mount();
    expect(
      screen.getByRole('group', { name: 'Playback controls' }).hasAttribute('data-spin-avoid'),
    ).toBe(true);
    cleanup();
    const clock = createSimulationClock({ durationSeconds: 120 });
    render(
      <I18nProvider environment={env('en-US')}>
        <PlaybackControls
          variant="overlay"
          clock={clock}
          sampleIntervalSeconds={1}
          waitingChunkIndex={null}
        />
      </I18nProvider>,
    );
    expect(
      screen.getByRole('group', { name: 'Playback controls' }).hasAttribute('data-spin-avoid'),
    ).toBe(true);
  });
  it('opens paused: the clock never autoplays (PB-8)', () => {
    const { clock } = mount();
    expect(clock.snapshot().playIntent).toBe(false);
  });

  it('announces once per user action and never on clock ticks (10.4)', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const { clock } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(spy).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i += 1)
      act(() => {
        clock.advance(0.1);
      });
    expect(spy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(spy).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByRole('group', { name: 'Playback controls' }), { key: ']' });
    expect(spy).toHaveBeenCalledTimes(3);
    // Step and seek do not announce: the time text is visible.
    fireEvent.click(screen.getByRole('button', { name: 'Step forward' }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '50' } });
    expect(spy).toHaveBeenCalledTimes(3);
    expect(clock.snapshot().timeSeconds).toBe(50);
  });

  it('prevents default for mapped keys only (10.2)', () => {
    mount();
    const group = screen.getByRole('group', { name: 'Playback controls' });
    expect(fireEvent.keyDown(group, { key: ' ' })).toBe(false);
    expect(fireEvent.keyDown(group, { key: 'a' })).toBe(true);
    expect(fireEvent.keyDown(group, { key: 'ArrowRight', ctrlKey: true })).toBe(true);
  });

  it('shows the waiting chunk index while blocked (8.9)', () => {
    mount('en-US', 3);
    expect(screen.getByText('Loading replay data (part 3)')).toBeTruthy();
  });

  it('never overrides the shell focus ring (10.8)', () => {
    const source = readFileSync(join(here, 'PlaybackControls.tsx'), 'utf8');
    expect(source).not.toMatch(/outline\s*:\s*(none|0)/);
    const tokens = readFileSync(
      join(here, '..', '..', '..', 'shared', 'a11y', 'tokens.css'),
      'utf8',
    );
    expect(tokens).toMatch(/:focus-visible\s*\{[^}]*var\(--focus-ring\)/);
  });
});

describe('prefersReducedMotion', () => {
  it('reads the media query once', () => {
    expect(prefersReducedMotion(() => ({ matches: true }))).toBe(true);
    expect(prefersReducedMotion(() => ({ matches: false }))).toBe(false);
    expect(prefersReducedMotion(undefined)).toBe(false);
  });
});

describe('startPlaybackLoop', () => {
  function rafHarness() {
    let next = 1;
    const queue = new Map<number, (t: number) => void>();
    return {
      raf: (cb: (t: number) => void) => {
        const id = next;
        next += 1;
        queue.set(id, cb);
        return id;
      },
      caf: (id: number) => queue.delete(id),
      pending: () => queue.size,
      tick: (now: number) => {
        const [id, cb] = [...queue][0] ?? [];
        if (id === undefined || cb === undefined) return false;
        queue.delete(id);
        cb(now);
        return true;
      },
    };
  }

  it('stops when paused and caps a 1 s gap at 0.25 s (4.13)', () => {
    const h = rafHarness();
    const clock = createSimulationClock({ durationSeconds: 120 });
    const repaint = vi.fn();
    const stop = startPlaybackLoop({
      clock,
      map: { triggerRepaint: repaint },
      raf: h.raf,
      caf: h.caf,
      counts: () => ({ shown: 10, total: 10 }),
      onShownLimit: vi.fn(),
    });
    expect(h.pending()).toBe(0);
    clock.play();
    expect(h.pending()).toBe(1);
    h.tick(1000);
    h.tick(2000); // a 1 s gap: only 0.25 s counts
    expect(clock.snapshot().timeSeconds).toBeCloseTo(0.25, 6);
    expect(repaint).toHaveBeenCalledTimes(2);
    clock.pause();
    h.tick(2016); // one final repaint for the pause, then the chain stops
    expect(h.pending()).toBe(0);
    stop();
  });

  it('calls onShownLimit when fps drops below 20 (6.5)', () => {
    const h = rafHarness();
    const clock = createSimulationClock({ durationSeconds: 7200 });
    const onShownLimit = vi.fn();
    startPlaybackLoop({
      clock,
      map: { triggerRepaint: vi.fn() },
      raf: h.raf,
      caf: h.caf,
      counts: () => ({ shown: 300, total: 300 }),
      onShownLimit,
    });
    clock.play();
    // 10 fps for 3 seconds.
    for (let now = 0; now <= 3000; now += 100) h.tick(now);
    expect(onShownLimit).toHaveBeenCalled();
    const [limit] = onShownLimit.mock.calls[0] as [number];
    expect(limit).toBeLessThan(300);
    expect(limit).toBeGreaterThanOrEqual(25);
  });
  it('restores vehicles once a full window runs at 40 fps or more (6.6)', () => {
    const h = rafHarness();
    const clock = createSimulationClock({ durationSeconds: 7200 });
    const onShownLimit = vi.fn();
    startPlaybackLoop({
      clock,
      map: { triggerRepaint: vi.fn() },
      raf: h.raf,
      caf: h.caf,
      // The detail model reduced the fleet to 25 of 300 earlier.
      counts: () => ({ shown: 25, total: 300 }),
      onShownLimit,
    });
    clock.play();
    // 62.5 fps (16 ms frames) for 8 seconds: more than the 5 s window.
    for (let now = 0; now <= 8000; now += 16) h.tick(now);
    expect(onShownLimit).toHaveBeenCalled();
    const [limit] = onShownLimit.mock.calls[0] as [number | null];
    expect(limit === null || limit > 25).toBe(true);
  });
});
