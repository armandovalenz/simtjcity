// Run measurements (Requirements 17.1, 17.2, 17.4; design "run-finalizer" step 6). Wall
// clock and queue time come from the ECS task timestamps, the cost is an estimate from the
// Fargate ARM64 list prices read from Limits_Parameters (SR-05). A missing price omits the
// cost and never blocks a terminal status.
import { MAX_METRIC_VALUE, MAX_RUN_RUNTIME_SECONDS, type RunMeasurements } from '@simtj/contracts';
import type { Metrics } from '../ports/metrics.js';
import type { Prices } from '../api/limits.js';
import type { TaskStop } from './exit-codes.js';

export const COST_DECIMALS = 6;
const MIB_PER_GB = 1024;
/** ECS reports CPU in units of 1/1024 vCPU. */
const CPU_UNITS_PER_VCPU = 1024;

export interface MeasurementsResult {
  readonly measurements: RunMeasurements | undefined;
  /** True when the cost could not be computed because a price was missing or invalid. */
  readonly priceUnavailable: boolean;
}

function secondsBetween(fromIso: string | null, toIso: string | null): number | undefined {
  if (fromIso === null || toIso === null) return undefined;
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return undefined;
  return (to - from) / 1000;
}

function price(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max);
const round = (value: number): number => Number(value.toFixed(COST_DECIMALS));

/**
 * Pure. `wallClockSeconds` = `stoppedAt − startedAt`; `queueSeconds` = `startedAt − createdAt`;
 * `estimatedCostUsd` = vCPU × hours × vCPU price + GB × hours × GB price, rounded to six
 * decimals, always labelled `costIsEstimate: true`. `undefined` measurements when the task
 * timestamps are unknown (the task never started).
 */
export function computeMeasurements(
  stop: Pick<TaskStop, 'startedAt' | 'stoppedAt' | 'cpu' | 'memory'>,
  createdAtIso: string,
  prices: Prices,
): MeasurementsResult {
  const wallClockSeconds = secondsBetween(stop.startedAt, stop.stoppedAt);
  const queueSeconds = secondsBetween(createdAtIso, stop.startedAt);
  if (wallClockSeconds === undefined || queueSeconds === undefined) {
    return { measurements: undefined, priceUnavailable: false };
  }
  const base = {
    wallClockSeconds: clamp(wallClockSeconds, MAX_RUN_RUNTIME_SECONDS),
    queueSeconds: clamp(queueSeconds, MAX_RUN_RUNTIME_SECONDS),
    costIsEstimate: true as const,
  };
  const vcpuPrice = price(prices.fargateArm64VcpuHourUsd);
  const gbPrice = price(prices.fargateArm64GbHourUsd);
  if (
    vcpuPrice === undefined ||
    gbPrice === undefined ||
    stop.cpu === null ||
    stop.memory === null
  ) {
    return {
      measurements: base,
      priceUnavailable: vcpuPrice === undefined || gbPrice === undefined,
    };
  }
  const hours = wallClockSeconds / 3600;
  const cost =
    (stop.cpu / CPU_UNITS_PER_VCPU) * hours * vcpuPrice +
    (stop.memory / MIB_PER_GB) * hours * gbPrice;
  return {
    measurements: { ...base, estimatedCostUsd: round(clamp(cost, MAX_METRIC_VALUE)) },
    priceUnavailable: false,
  };
}

/**
 * Emits `wallClockSeconds` and `estimatedCostUsd` through the Metrics port (EMF, namespace
 * `SimTJ/Simulation`, dimension `environment`, no user identifier; 17.4).
 */
export function emitMeasurements(
  metrics: Metrics,
  environment: string,
  measurements: RunMeasurements,
): void {
  const dimensions = { environment };
  metrics.value('wallClockSeconds', measurements.wallClockSeconds, 'Seconds', dimensions);
  if (measurements.estimatedCostUsd !== undefined) {
    metrics.value('estimatedCostUsd', measurements.estimatedCostUsd, 'None', dimensions);
  }
}
