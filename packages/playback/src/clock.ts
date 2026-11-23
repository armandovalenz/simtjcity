// Simulation_Clock (Requirement 4). Simulation time is an exact integer number of
// microsecond ticks (PB-6), so it is an integer function of the total wall ticks
// fed to `advance`, whatever the frame split. The clock never reads system time:
// the Playback_Loop passes frame deltas derived with `frameDeltaTicks` (4.1).
import {
  MAX_FRAME_DELTA_SECONDS,
  PLAYBACK_SPEEDS,
  TICKS_PER_SECOND,
  type PlaybackSpeed,
} from './constants.js';

export type ClockResult = { ok: true } | { ok: false; code: 'PLAYBACK_INVALID_SPEED' };

export interface ClockSnapshot {
  readonly timeTicks: number;
  readonly timeSeconds: number;
  readonly speed: PlaybackSpeed;
  /** Repeat (Requirement 18): with it on, time wraps at the duration instead of pausing. */
  readonly loop: boolean;
  /** The user wants playback (Playing or PlayPending). */
  readonly playIntent: boolean;
  /** The chunk for the current time is not decoded yet (8.9). */
  readonly blocked: boolean;
  /** `playIntent && !blocked`: time advances only in this state. */
  readonly isPlaying: boolean;
  readonly durationSeconds: number;
}

export interface SimulationClock {
  /** At `durationSeconds` it seeks to 0 first (PB-8). Never autoplays. */
  play(): void;
  pause(): void;
  /** Rounds to a tick and clamps to [0, duration]; `NaN` is ignored (4.6). */
  seek(simTimeSeconds: number): void;
  /** A multiplier outside `PLAYBACK_SPEEDS` returns an error and keeps the speed (4.2). */
  setSpeed(multiplier: number): ClockResult;
  /** Pauses and lands on the next or previous multiple of the sample interval (4.5). */
  step(direction: 1 | -1): void;
  /** No-op unless `isPlaying`; ignores a delta that is not finite and positive (4.3, 4.4). */
  advance(wallDeltaSeconds: number): void;
  setBlocked(blocked: boolean): void;
  /**
   * Holds time while the Loading_Overlay covers the map (26.1): like `setBlocked` no time advances
   * and `isPlaying` is false, but the chunk loader does not own it, so neither undoes the other.
   * `snapshot().blocked` is true while either is set.
   */
  setHeld(held: boolean): void;
  /** Requirement 18. Changes no other field and fires only when the value changes. */
  setLoop(on: boolean): void;
  setSampleInterval(seconds: number): void;
  snapshot(): ClockSnapshot;
  /** Fires on play state, speed, seek, step and block changes, not on each `advance`. */
  subscribe(fn: (s: ClockSnapshot) => void): () => void;
}

/** Speeds are multiples of 0.25, so `speed × 4` is an exact integer from 1 to 64. */
const QUARTERS = 4;

function toTicks(seconds: number): number {
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function createSimulationClock(o: {
  durationSeconds: number;
  sampleIntervalSeconds?: number;
  speed?: PlaybackSpeed;
}): SimulationClock {
  const durationTicks = Math.max(
    0,
    toTicks(Number.isFinite(o.durationSeconds) ? o.durationSeconds : 0),
  );
  let sampleTicks = Math.max(1, toTicks(o.sampleIntervalSeconds ?? 1));
  let speed: PlaybackSpeed = o.speed ?? 1;
  let timeTicks = 0;
  let loop = false;
  /** Remainder, in quarter-ticks, of the speed multiplication. Reset on seek, step, setSpeed. */
  let remainder = 0;
  let playIntent = false;
  let blocked = false;
  let held = false;
  const listeners = new Set<(s: ClockSnapshot) => void>();

  const snapshot = (): ClockSnapshot => ({
    timeTicks,
    timeSeconds: timeTicks / TICKS_PER_SECOND,
    speed,
    loop,
    playIntent,
    blocked: blocked || held,
    isPlaying: playIntent && !blocked && !held,
    durationSeconds: durationTicks / TICKS_PER_SECOND,
  });
  const notify = (): void => {
    const s = snapshot();
    for (const fn of [...listeners]) fn(s);
  };
  const clampTicks = (t: number): number => Math.min(durationTicks, Math.max(0, t));

  const seek = (simTimeSeconds: number): void => {
    if (Number.isNaN(simTimeSeconds)) return;
    timeTicks = clampTicks(toTicks(simTimeSeconds));
    remainder = 0;
    notify();
  };

  return {
    play() {
      if (playIntent && timeTicks < durationTicks) return;
      if (timeTicks >= durationTicks) {
        timeTicks = 0;
        remainder = 0;
      }
      playIntent = true;
      notify();
    },
    pause() {
      if (!playIntent) return;
      playIntent = false;
      notify();
    },
    seek,
    setSpeed(multiplier) {
      if (!(PLAYBACK_SPEEDS as readonly number[]).includes(multiplier)) {
        return { ok: false, code: 'PLAYBACK_INVALID_SPEED' };
      }
      speed = multiplier as PlaybackSpeed;
      remainder = 0;
      notify();
      return { ok: true };
    },
    step(direction) {
      const s = sampleTicks;
      timeTicks = clampTicks(
        direction === 1 ? (Math.floor(timeTicks / s) + 1) * s : (Math.ceil(timeTicks / s) - 1) * s,
      );
      remainder = 0;
      playIntent = false;
      notify();
    },
    advance(wallDeltaSeconds) {
      if (!(playIntent && !blocked && !held)) return;
      if (!Number.isFinite(wallDeltaSeconds) || wallDeltaSeconds <= 0) return;
      const total = toTicks(wallDeltaSeconds) * (speed * QUARTERS) + remainder;
      const simTicks = Math.floor(total / QUARTERS);
      remainder = total - simTicks * QUARTERS;
      const raw = timeTicks + simTicks;
      if (loop && durationTicks > 0) {
        // The wrap keeps playIntent and the remainder, so time stays an exact integer
        // function of total wall ticks (18.3, 18.5). It fires no callback (18.6).
        timeTicks = raw % durationTicks;
        return;
      }
      timeTicks = Math.min(durationTicks, raw);
      if (timeTicks >= durationTicks) {
        playIntent = false;
        remainder = 0;
        notify();
      }
    },
    setBlocked(next) {
      if (blocked === next) return;
      blocked = next;
      notify();
    },
    setHeld(next) {
      if (held === next) return;
      held = next;
      notify();
    },
    setLoop(on) {
      if (loop === on) return;
      loop = on;
      notify();
    },
    setSampleInterval(seconds) {
      if (Number.isFinite(seconds) && seconds > 0) sampleTicks = Math.max(1, toTicks(seconds));
    },
    snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/**
 * Wall-clock delta in integer ticks (microseconds) between two frame timestamps
 * (milliseconds). Each timestamp is rounded to a tick before subtracting, so
 * consecutive deltas telescope exactly. The first frame yields 0, and a gap is
 * capped at `MAX_FRAME_DELTA_SECONDS` (4.13).
 */
export function frameDeltaTicks(prevTimestampMs: number | null, nowTimestampMs: number): number {
  if (prevTimestampMs === null) return 0;
  if (!Number.isFinite(prevTimestampMs) || !Number.isFinite(nowTimestampMs)) return 0;
  const delta = Math.round(nowTimestampMs * 1000) - Math.round(prevTimestampMs * 1000);
  if (delta <= 0) return 0;
  return Math.min(delta, MAX_FRAME_DELTA_SECONDS * TICKS_PER_SECOND);
}
