import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REDUCED_MOTION_QUERY, prefersReducedMotion, useReducedMotion } from './use-reduced-motion';

type Listener = () => void;

/** A `matchMedia` stand-in whose `matches` the test flips. */
function fakeMatchMedia(initial: boolean) {
  const listeners = new Set<Listener>();
  const list = {
    matches: initial,
    addEventListener: (_type: string, l: Listener) => listeners.add(l),
    removeEventListener: (_type: string, l: Listener) => listeners.delete(l),
  };
  const matchMedia = vi.fn((query: string) => {
    expect(query).toBe(REDUCED_MOTION_QUERY);
    return list;
  });
  return {
    matchMedia,
    set(matches: boolean) {
      list.matches = matches;
      for (const l of listeners) l();
    },
    listeners,
  };
}

describe('Feature: scenario-comparison', () => {
  describe('chart reduced motion (18.11)', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('reduces motion when the query matches or cannot be asked', () => {
      expect(prefersReducedMotion(undefined)).toBe(true);
      expect(prefersReducedMotion(() => ({ matches: true }))).toBe(true);
      expect(prefersReducedMotion(() => ({ matches: false }))).toBe(false);
    });

    it('animates without the preference and follows a change of it', () => {
      const fake = fakeMatchMedia(false);
      vi.stubGlobal('matchMedia', fake.matchMedia);
      const { result, unmount } = renderHook(() => useReducedMotion());
      expect(result.current).toBe(false);
      act(() => {
        fake.set(true);
      });
      expect(result.current).toBe(true);
      unmount();
      expect(fake.listeners.size).toBe(0);
    });

    it('does not animate in jsdom, which has no matchMedia', () => {
      const { result } = renderHook(() => useReducedMotion());
      expect(result.current).toBe(true);
    });
  });
});
