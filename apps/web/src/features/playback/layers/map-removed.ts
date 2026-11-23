// Cleanup helper for effects that outlive their map. The shell's Map_Provider removes the
// MapLibre map before React runs child effect cleanups, so `map.style` is already undefined and
// `getLayer`, `getSource` and `hasImage` throw a TypeError ("reading 'getImage'" and the like).
// There is nothing left to remove then, so that one failure is not an error.

/**
 * Runs `cleanup`, tolerating the TypeError a removed map throws. Anything else (a non-TypeError)
 * is rethrown, so a real fault in the cleanup is not hidden.
 */
export function tolerateRemovedMap(cleanup: () => void): void {
  try {
    cleanup();
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
  }
}
