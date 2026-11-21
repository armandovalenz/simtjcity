// Playback_Loop (Requirements 4.13, 6.5, 6.6). One requestAnimationFrame chain advances the clock
// by the capped frame delta and asks the map to repaint. It runs only while the clock is playing or
// a one-shot repaint is pending (seek, step, block change; the clock fires its subscribers for
// each), and stops otherwise, so a paused replay costs nothing. Simulation time never depends on
// the frame rate: the clock integrates the capped wall deltas (Property 13).
import {
  CAMERA_MAX_DT_SECONDS,
  decidePedestrians,
  decideVisibleCount,
  FPS_WINDOW_SECONDS,
  frameDeltaTicks,
  TICKS_PER_SECOND,
  type SimulationClock,
} from '@simtj/playback';

export interface LoopOptions {
  clock: Pick<SimulationClock, 'advance' | 'snapshot' | 'subscribe'>;
  map: { triggerRepaint(): void };
  raf: (cb: (timestampMs: number) => void) => number;
  caf: (handle: number) => void;
  /** Vehicles the layer currently reports (shown, total); used for the 6.5 decision. */
  counts: () => { shown: number; total: number };
  /** Called with the new shown limit (`null` = all) when the count changes. */
  onShownLimit: (limit: number | null, counts: { shown: number; total: number }) => void;
  /**
   * The camera (Requirements 16.18, 17.4): called after `clock.advance` with the real wall delta in
   * seconds, capped, and the clock speed, never with the scaled simulation delta. The loop keeps
   * running while `needsFrame()` is true, so a paused clock still lets a follow converge.
   */
  camera?: {
    onFrame(wallDtSeconds: number, speedMultiplier: number): void;
    needsFrame(): boolean;
  };
  /** The pedestrian fallback (18.19, 18.20): judged before the vehicle count, never turns the layer on. */
  pedestrians?: { isOn(): boolean; onAutoOff(): void };
}

const DECISION_INTERVAL_MS = 1000;
/**
 * History kept beyond the FPS window. The detail model restores vehicles only when the oldest frame
 * it sees is at least a full window old; trimming to exactly the window would never satisfy that.
 */
const HISTORY_MARGIN_MS = 1000;

export function startPlaybackLoop(o: LoopOptions): () => void {
  let handle: number | null = null;
  let prev: number | null = null;
  let stopped = false;
  let lastDecisionAt: number | null = null;
  let frames: number[] = [];

  const frame = (now: number): void => {
    handle = null;
    if (stopped) return;
    o.clock.advance(frameDeltaTicks(prev, now) / TICKS_PER_SECOND);
    const wallDt =
      prev === null ? 0 : Math.min(Math.max((now - prev) / 1000, 0), CAMERA_MAX_DT_SECONDS);
    prev = now;
    o.camera?.onFrame(wallDt, o.clock.snapshot().speed);
    frames.push(now);
    const cutoff = now - FPS_WINDOW_SECONDS * 1000 - HISTORY_MARGIN_MS;
    if ((frames[0] as number) < cutoff) frames = frames.filter((t) => t >= cutoff);
    o.map.triggerRepaint();
    lastDecisionAt ??= now;
    if (now - lastDecisionAt >= DECISION_INTERVAL_MS) {
      lastDecisionAt = now;
      if (
        o.pedestrians?.isOn() === true &&
        decidePedestrians({ layerOn: true, frameTimesMs: frames }) === 'turnOff'
      ) {
        // The decoration goes first; the vehicle count is judged on frames drawn without it (18.19, 18.20).
        o.pedestrians.onAutoOff();
        frames = [];
      } else {
        const { shown, total } = o.counts();
        const next = decideVisibleCount({ frameTimesMs: frames, shown, total });
        if (next !== shown) o.onShownLimit(next >= total ? null : next, { shown: next, total });
      }
    }
    if (o.clock.snapshot().isPlaying || o.camera?.needsFrame() === true) schedule();
    else {
      // Idle: the next wake-up starts a fresh measurement, so a pause is not a slow frame.
      prev = null;
      frames = [];
      lastDecisionAt = null;
    }
  };

  function schedule(): void {
    if (handle === null && !stopped) handle = o.raf(frame);
  }

  const unsubscribe = o.clock.subscribe(() => {
    schedule();
  });
  if (o.clock.snapshot().isPlaying) schedule();

  return () => {
    stopped = true;
    unsubscribe();
    if (handle !== null) o.caf(handle);
    handle = null;
  };
}

/** `true` when the user asked the system for reduced motion; read once at mount (10.5). */
export function prefersReducedMotion(
  matchMedia: ((query: string) => { matches: boolean }) | undefined,
): boolean {
  return matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}
