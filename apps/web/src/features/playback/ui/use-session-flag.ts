// A boolean remembered for the browser session (sessionStorage), so a collapsed panel stays
// collapsed while the user moves around the app. Storage can be missing or blocked: then the flag
// still works, it is just not remembered.
import { useCallback, useState } from 'react';

function read(key: string): boolean | null {
  try {
    const value = window.sessionStorage.getItem(key);
    return value === '1' ? true : value === '0' ? false : null;
  } catch {
    return null;
  }
}

export function useSessionFlag(
  key: string,
  initial: () => boolean,
): readonly [boolean, (next: boolean) => void] {
  const [value, setValue] = useState<boolean>(() => read(key) ?? initial());
  const set = useCallback(
    (next: boolean) => {
      setValue(next);
      try {
        window.sessionStorage.setItem(key, next ? '1' : '0');
      } catch {
        // Not remembered; the flag still holds for this mount.
      }
    },
    [key],
  );
  return [value, set];
}

/** Short viewports start with the side panels collapsed so the map stays the main surface. */
export function panelsOpenByDefault(): boolean {
  return window.innerHeight >= 600;
}
