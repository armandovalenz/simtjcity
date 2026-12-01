// The horizon haze: strength from the pitch, decorative, no transition. Pure level function as a
// table, plus the component against a map double that fires `pitch`.
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it } from 'vitest';
import { HAZE_SOFT_FROM_PITCH, HAZE_STRONG_FROM_PITCH, SceneHaze, hazeLevel } from './SceneHaze';

afterEach(cleanup);

describe('hazeLevel', () => {
  it.each([
    [0, 'none'],
    [HAZE_SOFT_FROM_PITCH - 1, 'none'],
    [HAZE_SOFT_FROM_PITCH, 'soft'],
    [HAZE_STRONG_FROM_PITCH - 1, 'soft'],
    [HAZE_STRONG_FROM_PITCH, 'strong'],
    [60, 'strong'],
    [Number.NaN, 'none'],
  ])('pitch %s is %s', (pitch, level) => {
    expect(hazeLevel(pitch)).toBe(level);
  });
});

describe('SceneHaze', () => {
  function pitchMap(initial: number) {
    const state = { pitch: initial };
    const handlers = new Set<() => void>();
    const map = {
      getPitch: () => state.pitch,
      on: (_e: string, fn: () => void) => handlers.add(fn),
      off: (_e: string, fn: () => void) => handlers.delete(fn),
    };
    return {
      map: map as unknown as MlMap,
      set: (p: number): void => {
        state.pitch = p;
        act(() => {
          for (const fn of [...handlers]) fn();
        });
      },
      handlers,
    };
  }
  it('shows at the default replay pitch, as decoration only', () => {
    const m = pitchMap(60);
    render(<SceneHaze map={m.map} />);
    const haze = screen.getByTestId('scene-haze');
    expect(haze.getAttribute('aria-hidden')).toBe('true');
    expect(haze.getAttribute('data-haze')).toBe('strong');
    expect(haze.className).toContain('pointer-events-none');
    expect(haze.getAttribute('style')).toBeNull();
  });
  it('follows the pitch and disappears for a top-down view', () => {
    const m = pitchMap(40);
    render(<SceneHaze map={m.map} />);
    expect(screen.getByTestId('scene-haze').getAttribute('data-haze')).toBe('soft');
    m.set(10);
    expect(screen.queryByTestId('scene-haze')).toBeNull();
    m.set(65);
    expect(screen.getByTestId('scene-haze').getAttribute('data-haze')).toBe('strong');
  });
  it('renders nothing without a map and stops listening on unmount', () => {
    const none = render(<SceneHaze map={null} />);
    expect(none.container.innerHTML).toBe('');
    const m = pitchMap(60);
    const view = render(<SceneHaze map={m.map} />);
    expect(m.handlers.size).toBeGreaterThan(0);
    view.unmount();
    expect(m.handlers.size).toBe(0);
  });
});
