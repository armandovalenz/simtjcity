// Loading_Overlay rules (Requirement 26): the steps of the load, the displayed progress, the gate
// that decides when the map is uncovered, and the order of the flavour lines. Pure: no timers, no
// DOM, no randomness other than the seeded stream below, so every rule is property-testable.

export type LoadStepId = 'replay' | 'vehicles' | 'people';
export type LoadStepStatus = 'pending' | 'active' | 'done' | 'failed';

export interface LoadStep {
  id: LoadStepId;
  status: LoadStepStatus;
  /** Bytes received so far. Never read as more than `totalBytes`. */
  loadedBytes: number;
  /** Bytes expected, or `null` when no trustworthy total exists (that step is indeterminate). */
  totalBytes: number | null;
}

/** The dialog offers "Show now" after this long (26.8). */
export const LOADING_SKIP_AFTER_MS = 8000;
/** One flavour line is shown for this long (26.10). */
export const LOADING_FLAVOUR_INTERVAL_MS = 2500;
/** Progress shown while any step is unfinished never reaches 1 (26.4). */
export const LOADING_PROGRESS_CAP = 0.99;

export const isStepFinished = (s: Pick<LoadStep, 'status'>): boolean =>
  s.status === 'done' || s.status === 'failed';

/** True when every step is `done` or `failed`. An empty list has nothing left to load. */
export const allStepsFinished = (steps: readonly Pick<LoadStep, 'status'>[]): boolean =>
  steps.every(isStepFinished);

/** Bytes of a step clamped into `[0, totalBytes]` (a negative or `NaN` count reads as 0). */
function clampedLoaded(s: LoadStep): number {
  const raw = Number.isFinite(s.loadedBytes) ? Math.max(0, s.loadedBytes) : 0;
  return s.totalBytes === null ? raw : Math.min(raw, s.totalBytes);
}

export interface LoadProgress {
  /** Displayed fraction in [0, 1]. Equals 1 only when every step is finished. */
  fraction: number;
  /** False while an unfinished step has no known total: the bar then shows no value (26.5). */
  determinate: boolean;
}

/**
 * The displayed progress after the steps changed. `previous` is the fraction displayed before.
 *
 * - All steps finished: exactly 1.
 * - An unfinished step without a known total: indeterminate, the fraction stays where it was.
 * - Otherwise the byte-weighted fraction over the steps, capped below 1, and never below `previous`.
 *
 * Precondition of the monotonic guarantee: between two calls no step moves backwards (statuses only
 * advance, bytes only grow). The view keeps each step's latest state, so that holds.
 */
export function advanceProgress(previous: number, steps: readonly LoadStep[]): LoadProgress {
  const before = Number.isFinite(previous) ? Math.min(1, Math.max(0, previous)) : 0;
  if (allStepsFinished(steps)) return { fraction: 1, determinate: true };
  const held = Math.min(before, LOADING_PROGRESS_CAP);
  if (steps.some((s) => !isStepFinished(s) && s.totalBytes === null)) {
    return { fraction: held, determinate: false };
  }
  let weight = 0;
  let done = 0;
  for (const s of steps) {
    const total = s.totalBytes ?? 0;
    weight += total;
    done += isStepFinished(s) ? total : clampedLoaded(s);
  }
  if (weight <= 0) return { fraction: held, determinate: false };
  const computed = Math.min(LOADING_PROGRESS_CAP, done / weight);
  return { fraction: Math.max(held, computed), determinate: true };
}

/** The dialog is closed when every step is finished or the user chose "Show now". */
export function isGateOpen(steps: readonly LoadStep[], skipped: boolean): boolean {
  return skipped || allStepsFinished(steps);
}

/** Megabytes with one decimal, for "x.x of y.y MB" (decimal MB: 1 MB = 1 000 000 bytes). */
export function megabytes(bytes: number): string {
  const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  return (value / 1_000_000).toFixed(1);
}

function hashSeed(seed: string): number {
  // FNV-1a, 32 bit.
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A permutation of `0 … count - 1`, a pure function of `seed` and `count` (26.10). The same run
 * always shows the lines in the same order; two runs differ.
 */
export function flavourOrder(seed: string, count: number): number[] {
  const n = Number.isInteger(count) && count > 0 ? count : 0;
  const order = Array.from({ length: n }, (_, i) => i);
  const next = mulberry32(hashSeed(seed));
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const a = order[i] as number;
    order[i] = order[j] as number;
    order[j] = a;
  }
  return order;
}

/** The line index shown at `tick` (0, 1, 2, …): the order repeats once it runs out. */
export function flavourIndexAt(order: readonly number[], tick: number): number {
  if (order.length === 0) return 0;
  const t = Number.isInteger(tick) && tick >= 0 ? tick : 0;
  return order[t % order.length] as number;
}
