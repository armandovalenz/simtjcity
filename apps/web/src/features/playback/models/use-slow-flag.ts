// True once `active` has stayed true for `delayMs`: a state that is only worth showing when it is slow.
import { useEffect, useState } from 'react';

export function useSlowFlag(active: boolean, delayMs: number): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) {
      setSlow(false);
      return undefined;
    }
    const id = setTimeout(() => {
      setSlow(true);
    }, delayMs);
    return () => {
      clearTimeout(id);
    };
  }, [active, delayMs]);
  return slow;
}

/** How long a model load may take before "Loading 3D models…" appears (24.11). */
export const MODELS_SLOW_MS = 400;
