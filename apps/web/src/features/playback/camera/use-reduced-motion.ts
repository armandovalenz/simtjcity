// Reduced_Motion source (Requirements 16.9 to 16.11, PB-19). `effective = system || user`: the
// in-module toggle can only add reduction, never undo the system setting. The hook subscribes to
// `change` events, so a flipped system preference applies without a remount.
import { useCallback, useEffect, useState } from 'react';
import type { MediaQueryLike } from '../deps';

const QUERY = '(prefers-reduced-motion: reduce)';

export interface ReducedMotion {
  system: boolean;
  user: boolean;
  effective: boolean;
  setUser: (on: boolean) => void;
}

export function useReducedMotion(
  matchMedia: ((query: string) => MediaQueryLike) | undefined,
): ReducedMotion {
  const [system, setSystem] = useState(() => matchMedia?.(QUERY).matches === true);
  const [user, setUserState] = useState(false);
  useEffect(() => {
    if (matchMedia === undefined) return undefined;
    const list = matchMedia(QUERY);
    const read = (): void => {
      setSystem(matchMedia(QUERY).matches);
    };
    read();
    list.addEventListener?.('change', read);
    return () => {
      list.removeEventListener?.('change', read);
    };
  }, [matchMedia]);
  const setUser = useCallback((on: boolean) => {
    setUserState(on);
  }, []);
  return { system, user, effective: system || user, setUser };
}
