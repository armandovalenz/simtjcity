// Congestion overlay default: on whenever the run has per-edge metrics, until the user turns it off
// for the session. `preference` is the user's explicit choice (`null` = never touched), so the
// default follows the metrics (they load after the view mounts) and a user choice always wins.
import { useState } from 'react';
import type { EdgeMetrics } from './congestion-layer';

/** Whether the overlay is on: no metrics means off, whatever the preference; else the choice, else on. */
export function resolveCongestionOn(
  preference: boolean | null,
  edgeMetrics: EdgeMetrics | null,
): boolean {
  if (edgeMetrics === null) return false;
  return preference ?? true;
}

/**
 * The overlay state of one playback view: on by default with metrics, off without them, and an
 * explicit choice sticks for the life of the view (the session), including when the metrics change.
 */
export function useCongestionOn(
  edgeMetrics: EdgeMetrics | null,
): readonly [on: boolean, choose: (on: boolean) => void, chosen: boolean | null] {
  const [choice, setChoice] = useState<boolean | null>(null);
  return [resolveCongestionOn(choice, edgeMetrics), setChoice, choice] as const;
}
