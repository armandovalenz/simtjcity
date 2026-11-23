// Repeat control tests (task 31.2, Requirements 10.2, 18.1, 18.7, 18.9).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createSimulationClock } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import * as announceModule from '../../../shared/a11y/announce';
import { translateReplay } from '../replay/replay-catalog';
import { bindCanvasKeys } from './canvas-keys';
import { keyToAction, type KeyLike } from './keymap';
import { PlaybackControls } from './PlaybackControls';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});
function mount(language: Locale = 'en-US') {
  const clock = createSimulationClock({ durationSeconds: 120 });
  const ui = render(
    <I18nProvider environment={env(language)}>
      <PlaybackControls clock={clock} sampleIntervalSeconds={1} waitingChunkIndex={null} />
    </I18nProvider>,
  );
  return { clock, ...ui };
}
const key = (k: string, over: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...over,
});
describe('Repeat control', () => {
  it('is named Repeat in en-US and Repetir in es-MX, pressed only when Repeat is on (18.1)', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Repeat' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    cleanup();
    mount('es-MX');
    expect(screen.getByRole('button', { name: 'Repetir' })).toBeTruthy();
  });
  it('toggles with a click and announces once per toggle with the catalog text (18.7)', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const { clock } = mount();
    const button = screen.getByRole('button', { name: 'Repeat' });
    fireEvent.click(button);
    expect(clock.snapshot().loop).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith(translateReplay('en-US', 'repeatOn'));
    fireEvent.click(button);
    expect(clock.snapshot().loop).toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(translateReplay('en-US', 'repeatOff'));
  });
  it('is reachable by Tab order: a native button toggled by Space or Enter (10.2)', () => {
    mount();
    const button = screen.getByRole('button', { name: 'Repeat' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('tabindex')).not.toBe('-1');
  });
  it('toggles with L from the controls container and calls preventDefault (18.7)', () => {
    vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const { clock } = mount();
    const group = screen.getByRole('group', { name: 'Playback controls' });
    expect(fireEvent.keyDown(group, { key: 'l' })).toBe(false);
    expect(clock.snapshot().loop).toBe(true);
    expect(fireEvent.keyDown(group, { key: 'L' })).toBe(false);
    expect(clock.snapshot().loop).toBe(false);
  });
  it('toggles with L from the canvas container too', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const clock = createSimulationClock({ durationSeconds: 120 });
    const container = document.createElement('div');
    const stop = bindCanvasKeys(container, clock, {
      t: (k) => k as never,
      rt: (k) => translateReplay('en-US', k),
    });
    const event = new KeyboardEvent('keydown', { key: 'l', cancelable: true });
    container.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(clock.snapshot().loop).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    stop();
  });
  it('maps L and leaves Ctrl+L alone (keyToAction)', () => {
    expect(keyToAction(key('l'))).toEqual({ kind: 'toggleRepeat' });
    expect(keyToAction(key('L'))).toEqual({ kind: 'toggleRepeat' });
    expect(keyToAction(key('l', { ctrlKey: true }))).toBeNull();
    expect(keyToAction(key('L', { metaKey: true }))).toBeNull();
    expect(keyToAction(key('l', { altKey: true }))).toBeNull();
  });
  it('never announces on a wrap of the looping clock (18.7)', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const { clock } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Repeat' }));
    spy.mockClear();
    act(() => {
      clock.seek(119.9);
      clock.play();
      clock.advance(0.5);
    });
    expect(clock.snapshot().timeSeconds).toBeLessThan(1);
    expect(clock.snapshot().playIntent).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });
  it('opens paused with Repeat off by default, and with Repeat on never autoplays (18.9)', () => {
    const { clock } = mount();
    expect(clock.snapshot().loop).toBe(false);
    clock.setLoop(true);
    expect(clock.snapshot().playIntent).toBe(false);
  });
});
