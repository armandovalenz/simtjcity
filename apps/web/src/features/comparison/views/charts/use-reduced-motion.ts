// `prefers-reduced-motion` for the comparison charts (DESIGN.md motion rule). Charts animate only
// when the user has not asked for reduced motion. Without `matchMedia` (jsdom, an old engine) the
// charts do not animate, so unit tests render the final bars at once.
import { useEffect, useState } from 'react';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

type MatchMedia = (query: string) => Pick<MediaQueryList, 'matches'> & Partial<MediaQueryList>;

function currentMatchMedia(): MatchMedia | undefined {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? (query) => window.matchMedia(query)
    : undefined;
}

/** True when motion should be reduced: the query matches, or it cannot be asked. */
export function prefersReducedMotion(matchMedia: MatchMedia | undefined): boolean {
  return matchMedia === undefined ? true : matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => prefersReducedMotion(currentMatchMedia()));
  useEffect(() => {
    const matchMedia = currentMatchMedia();
    if (matchMedia === undefined) return undefined;
    const list = matchMedia(REDUCED_MOTION_QUERY);
    const update = (): void => {
      setReduced(list.matches);
    };
    update();
    list.addEventListener?.('change', update);
    return () => {
      list.removeEventListener?.('change', update);
    };
  }, []);
  return reduced;
}
