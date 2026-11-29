import type { Params } from '../../ports/services.js';
import type { LimitName } from '../../ports/types.js';

/** Defaults of the numeric limits (D-01: study areas are capped at 4 km²). */
export const DEFAULT_LIMITS: Readonly<Record<LimitName, number>> = {
  maxStudyAreaKm2: 4,
  maxAiRequestsPerUserPerDay: 30,
};

/** Parameter store fake. It never caches: every `getNumber` reads the current value. */
export class FakeParams implements Params {
  private readonly values = new Map<LimitName, number>(
    Object.entries(DEFAULT_LIMITS) as [LimitName, number][],
  );
  private readCount = 0;

  set(name: LimitName, value: number): void {
    this.values.set(name, value);
  }

  /** Number of `getNumber` calls so far; proves a handler reads per request. */
  get reads(): number {
    return this.readCount;
  }

  getNumber(name: LimitName): Promise<number> {
    this.readCount += 1;
    const value = this.values.get(name);
    return value === undefined
      ? Promise.reject(new Error(`ParameterNotFound: ${name}`))
      : Promise.resolve(value);
  }
}
