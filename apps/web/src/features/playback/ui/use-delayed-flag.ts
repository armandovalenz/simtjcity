// A flag that turns on only after `active` has stayed true for `delayMs`, and off at once when it
// ends: a load that finishes inside the delay never flashes an indicator (Requirement 29.1).
import { useEffect, useState } from 'react';
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active) {
      setOn(false);
      return undefined;
    }
    const id = setTimeout(() => {
      setOn(true);
    }, delayMs);
    return () => {
      clearTimeout(id);
    };
  }, [active, delayMs]);
  return active && on;
}
