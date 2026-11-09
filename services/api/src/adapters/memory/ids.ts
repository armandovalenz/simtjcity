import type { IdPrefix } from '@simtj/contracts';
import { monotonicFactory, type PRNG } from 'ulid';
import type { Clock, Ids } from '../../ports/services.js';

/** A small seeded PRNG (mulberry32), so test IDs are reproducible. */
export function seededPrng(seed: number): PRNG {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `<prefix>-<ULID in lowercase>` (GP-5). The factory is monotonic, so IDs made
 * within one millisecond still sort in creation order. The time comes from the
 * injected clock; pass a `seededPrng` for reproducible IDs.
 */
export class UlidIds implements Ids {
  private readonly factory: (seedTime?: number) => string;

  constructor(
    private readonly clock: Clock,
    prng?: PRNG,
  ) {
    this.factory = monotonicFactory(prng);
  }

  next(prefix: IdPrefix): string {
    return `${prefix}-${this.factory(this.clock.now().getTime()).toLowerCase()}`;
  }
}
