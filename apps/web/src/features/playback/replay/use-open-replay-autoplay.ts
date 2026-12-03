// Autoplay after "Open replay" (7.5, 15.7). Choosing "Open replay" is the user's request to watch
// the finished run, so the Simulation_Clock starts from 0 at the current speed as soon as the chunk
// for that time is decoded. Only this explicit action arms it: a page load still opens paused
// (PB-8), `prefers-reduced-motion: reduce` still opens paused (10.5), and a load that fails before
// the chunk is ready disarms it, so a later "Try again" opens paused too. The Loading_Overlay keeps
// holding the clock until the vehicle models finish (26.1); the play intent just waits behind it.
import { useCallback, useEffect, useRef } from 'react';
import type { SimulationClock } from '@simtj/playback';

export interface OpenReplayAutoplayInput {
  clock: Pick<SimulationClock, 'play' | 'seek' | 'snapshot'> | null;
  /** The replay is ready and the chunk for the current time is decoded. */
  chunkReady: boolean;
  /** The run or the replay ended in an error, invalid, forbidden, failed or cancelled state. */
  failed: boolean;
  /** The browser reports `prefers-reduced-motion: reduce` (10.5). */
  systemReducedMotion: boolean;
}

/** Returns the function the "Open replay" action calls before it opens the replay. */
export function useOpenReplayAutoplay(input: OpenReplayAutoplayInput): () => void {
  const { clock, chunkReady, failed, systemReducedMotion } = input;
  const armed = useRef(false);
  useEffect(() => {
    if (!armed.current) return;
    if (failed) {
      armed.current = false;
      return;
    }
    if (!chunkReady || clock === null) return;
    armed.current = false;
    if (clock.snapshot().timeTicks !== 0) clock.seek(0);
    clock.play();
  }, [clock, chunkReady, failed]);
  return useCallback(() => {
    armed.current = !systemReducedMotion;
  }, [systemReducedMotion]);
}
