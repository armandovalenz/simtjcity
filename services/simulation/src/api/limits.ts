// Limits_Parameters and the Fallback_Flag (Requirements 2.6, 7.9, 7.10). A snapshot is read
// from SSM through the `Ssm` port and reused for at most 60 seconds on the injected clock. A
// failed refresh is an error, never a default and never a stale value: a limit that cannot
// be read means no run is admitted.
import { MAX_UNROUTABLE_FRACTION_PATTERN } from '@simtj/contracts';
import { SimulationError } from '../errors/safe-error.js';
import type { Clock } from '../ports/clock.js';
import type { Ssm } from '../ports/ssm.js';

export const LIMITS_TTL_MS = 60_000;

export interface Limits {
  readonly maxConcurrentRuns: number;
  readonly maxRunsPerUserPerDay: number;
  readonly maxRunDurationSeconds: number;
  readonly maxStudyAreaKm2: number;
  /** A decimal string in [0, 1], copied verbatim into the Run_Input_Manifest. */
  readonly maxUnroutableFraction: string;
  readonly runTaskTimeoutSeconds: number;
}

export type FallbackMode = 'off' | 'precomputed';

export interface LimitsSnapshot {
  readonly limits: Limits;
  readonly fallbackMode: FallbackMode;
}

/** The two Fargate ARM64 list prices (SR-05); strings so a price keeps its decimals. */
export interface Prices {
  readonly fargateArm64VcpuHourUsd?: string;
  readonly fargateArm64GbHourUsd?: string;
}

export interface LimitsConfig {
  /** `/simtj/<env>/limits`, without a trailing slash. */
  readonly limitsPrefix: string;
  /** `/simtj/<env>/flags/fallbackMode`; absent means the flag does not exist (dev). */
  readonly fallbackFlagName?: string;
}

const unreadable = (): SimulationError =>
  new SimulationError('SERVICE_UNAVAILABLE', 'LIMITS_UNREADABLE');

function parseNumber(raw: string | undefined, integer: boolean): number {
  if (raw === undefined || raw.trim() === '') throw unreadable();
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw unreadable();
  }
  return value;
}

function parseFraction(raw: string | undefined): string {
  if (raw === undefined || !MAX_UNROUTABLE_FRACTION_PATTERN.test(raw)) throw unreadable();
  return raw;
}

function parseFallback(raw: string | undefined): FallbackMode {
  if (raw === 'off' || raw === 'precomputed') return raw;
  throw unreadable();
}

export class LimitsCache {
  private snapshot: { readonly value: LimitsSnapshot; readonly readAtMs: number } | undefined;
  private inflight: Promise<LimitsSnapshot> | undefined;
  private prices: { readonly value: Prices; readonly readAtMs: number } | undefined;

  constructor(
    private readonly ssm: Ssm,
    private readonly clock: Clock,
    private readonly config: LimitsConfig,
    private readonly ttlMs: number = LIMITS_TTL_MS,
  ) {}

  /** The snapshot, read at most `ttlMs` earlier. Throws 503 `SERVICE_UNAVAILABLE` on failure. */
  async get(): Promise<LimitsSnapshot> {
    const now = this.clock.nowMs();
    if (this.snapshot !== undefined && now - this.snapshot.readAtMs < this.ttlMs) {
      return this.snapshot.value;
    }
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  /** The Fargate prices; a missing price is `undefined` (the cost is omitted), a read error throws. */
  async getPrices(): Promise<Prices> {
    const now = this.clock.nowMs();
    if (this.prices !== undefined && now - this.prices.readAtMs < this.ttlMs) {
      return this.prices.value;
    }
    const [vcpu, gb] = await Promise.all([
      this.read('fargateArm64VcpuHourUsd'),
      this.read('fargateArm64GbHourUsd'),
    ]);
    const value: Prices = {
      ...(vcpu === undefined ? {} : { fargateArm64VcpuHourUsd: vcpu }),
      ...(gb === undefined ? {} : { fargateArm64GbHourUsd: gb }),
    };
    this.prices = { value, readAtMs: now };
    return value;
  }

  private async read(name: string): Promise<string | undefined> {
    try {
      return await this.ssm.getParameter(`${this.config.limitsPrefix}/${name}`);
    } catch {
      throw unreadable();
    }
  }

  private async refresh(): Promise<LimitsSnapshot> {
    // The time is taken before the reads, so the age is never understated.
    const startedAtMs = this.clock.nowMs();
    const flagName = this.config.fallbackFlagName;
    let flag: string | undefined = 'off';
    if (flagName !== undefined) {
      try {
        flag = await this.ssm.getParameter(flagName);
      } catch {
        throw unreadable();
      }
    }
    const [concurrent, daily, duration, area, fraction, timeout] = await Promise.all([
      this.read('maxConcurrentRuns'),
      this.read('maxRunsPerUserPerDay'),
      this.read('maxRunDurationSeconds'),
      this.read('maxStudyAreaKm2'),
      this.read('maxUnroutableFraction'),
      this.read('runTaskTimeoutSeconds'),
    ]);
    const value: LimitsSnapshot = {
      limits: {
        maxConcurrentRuns: parseNumber(concurrent, true),
        maxRunsPerUserPerDay: parseNumber(daily, true),
        maxRunDurationSeconds: parseNumber(duration, true),
        maxStudyAreaKm2: parseNumber(area, false),
        maxUnroutableFraction: parseFraction(fraction),
        runTaskTimeoutSeconds: parseNumber(timeout, true),
      },
      fallbackMode: parseFallback(flag),
    };
    this.snapshot = { value, readAtMs: startedAtMs };
    return value;
  }
}
