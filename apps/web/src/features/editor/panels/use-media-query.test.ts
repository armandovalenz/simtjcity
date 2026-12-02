// #308: the tool rail's tooltips open beside the rail when it is vertical (lg and up) and below the
// button when it is a horizontal row. The orientation comes from a media query hook.
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { railTooltipSide } from './ToolRail';
import { LG_QUERY, useMediaQuery, type MatchMedia } from './use-media-query';
function fakeMatchMedia(initial: boolean): {
  readonly matchMedia: MatchMedia;
  readonly set: (matches: boolean) => void;
  readonly queries: string[];
  readonly listeners: () => number;
} {
  let matches = initial;
  const fns = new Set<() => void>();
  const queries: string[] = [];
  const list = {
    get matches() {
      return matches;
    },
    addEventListener: (_: 'change', fn: () => void) => fns.add(fn),
    removeEventListener: (_: 'change', fn: () => void) => fns.delete(fn),
  };
  const matchMedia: MatchMedia = (query) => {
    queries.push(query);
    return list;
  };
  return {
    matchMedia,
    queries,
    listeners: () => fns.size,
    set: (next) => {
      matches = next;
      for (const fn of fns) fn();
    },
  };
}
describe('Feature: 2d-editor tool rail tooltip side (#308)', () => {
  it('opens to the right of a vertical rail and below a horizontal one', () => {
    expect(railTooltipSide(true)).toBe('right');
    expect(railTooltipSide(false)).toBe('bottom');
  });
  it('the lg query is the Tailwind lg breakpoint the rail turns vertical at', () => {
    expect(LG_QUERY).toBe('(min-width: 64rem)');
  });
  it('reports the query, follows changes and stops listening on unmount', () => {
    const fake = fakeMatchMedia(true);
    const { result, unmount } = renderHook(() => useMediaQuery(LG_QUERY, false, fake.matchMedia));
    expect(result.current).toBe(true);
    expect(fake.queries).toContain(LG_QUERY);
    act(() => {
      fake.set(false);
    });
    expect(result.current).toBe(false);
    expect(railTooltipSide(result.current)).toBe('bottom');
    unmount();
    expect(fake.listeners()).toBe(0);
  });
  it('falls back without matchMedia', () => {
    const { result } = renderHook(() => useMediaQuery(LG_QUERY, true, undefined));
    expect(result.current).toBe(true);
  });
});
