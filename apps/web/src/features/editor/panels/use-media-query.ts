// Whether a CSS media query matches, following changes. A tiny local hook: the shared barrel has
// none yet. Without `matchMedia` (node tests, old browsers) it reports `fallback`.
import { useEffect, useState } from 'react';
/** Tailwind's default `lg` breakpoint, where the tool rail turns vertical (`lg:flex-col`). */
export const LG_QUERY = '(min-width: 64rem)';
interface MediaQueryLike {
  readonly matches: boolean;
  addEventListener(type: 'change', fn: () => void): void;
  removeEventListener(type: 'change', fn: () => void): void;
}
export type MatchMedia = (query: string) => MediaQueryLike;
/** The window's `matchMedia`, read at call time so tests can stub it; undefined without one. */
const browserMatchMedia: MatchMedia = (query) => window.matchMedia(query);
function available(): MatchMedia | undefined {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? browserMatchMedia
    : undefined;
}
export function useMediaQuery(
  query: string,
  fallback = false,
  matchMedia: MatchMedia | undefined = available(),
): boolean {
  const [matches, setMatches] = useState(() => matchMedia?.(query).matches ?? fallback);
  useEffect(() => {
    if (matchMedia === undefined) return undefined;
    const list = matchMedia(query);
    const onChange = (): void => {
      setMatches(list.matches);
    };
    onChange();
    list.addEventListener('change', onChange);
    return () => {
      list.removeEventListener('change', onChange);
    };
  }, [query, matchMedia]);
  return matches;
}
