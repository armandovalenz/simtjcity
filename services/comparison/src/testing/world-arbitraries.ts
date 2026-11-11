// Generators for handler-level and createComparison-level properties: a baseline and 1..3
// candidates built with `fixedSnapshot`, each field independently equal to the baseline or
// different. Every run has its own scenario version (so no two versions collide on a key).
// Generators draw nothing from the clock and set no runs or seed.
import fc from 'fast-check';
import type { RunSnapshot } from '../engine/snapshots.js';
import { fixedSnapshot } from './fixed-snapshots.js';

export interface WorldFlags {
  networkRevisionId: boolean;
  demandRevisionId: boolean;
  seed: boolean;
  durationSeconds: boolean;
  sumoVersion: boolean;
  interventionsChecksum: boolean;
}

export const worldFlagsArbitrary: fc.Arbitrary<WorldFlags> = fc.record({
  networkRevisionId: fc.boolean(),
  demandRevisionId: fc.boolean(),
  seed: fc.boolean(),
  durationSeconds: fc.boolean(),
  sumoVersion: fc.boolean(),
  interventionsChecksum: fc.boolean(),
});

export const NO_WORLD_DIFF: WorldFlags = Object.freeze({
  networkRevisionId: false,
  demandRevisionId: false,
  seed: false,
  durationSeconds: false,
  sumoVersion: false,
  interventionsChecksum: false,
});

const pad = (n: number): string => String(n).padStart(26, '0');
const versionOf = (n: number): string => `v${String(n).padStart(6, '0')}`;

/**
 * Same demand id implies same network in real data, so a network difference always comes
 * with a demand revision difference.
 */
export function normalizeFlags(f: WorldFlags): WorldFlags {
  return f.networkRevisionId ? { ...f, demandRevisionId: true } : f;
}

export interface MetricDraw {
  meanTravelTimeSeconds: number;
  meanWaitingTimeSeconds: number;
  totalDelaySeconds: number;
  throughputVehicles: number;
  meanStopCount: number;
}

const metricArbitrary: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 9, arbitrary: fc.integer({ min: 1, max: 100000 }).map((n) => n / 10) },
);

export const metricDrawArbitrary: fc.Arbitrary<MetricDraw> = fc.record({
  meanTravelTimeSeconds: metricArbitrary,
  meanWaitingTimeSeconds: metricArbitrary,
  totalDelaySeconds: metricArbitrary,
  throughputVehicles: metricArbitrary,
  meanStopCount: metricArbitrary,
});

export function buildWorldSnapshots(
  flags: readonly WorldFlags[],
  metrics: readonly MetricDraw[],
): RunSnapshot[] {
  const baseline = fixedSnapshot({
    n: 1,
    scenarioVersionId: versionOf(1),
    metrics: metrics[0] ?? {},
  });
  const candidates = flags.map((raw, k) => {
    const f = normalizeFlags(raw);
    const n = k + 2;
    return fixedSnapshot({
      n,
      scenarioVersionId: versionOf(n),
      metrics: metrics[k + 1] ?? {},
      ...(f.networkRevisionId ? { networkRevisionId: `net-${pad(n)}` } : {}),
      ...(f.demandRevisionId ? { demandRevisionId: `demand-${pad(n)}` } : {}),
      ...(f.seed ? { seed: 1000 + n } : {}),
      ...(f.durationSeconds ? { durationSeconds: 1800 + n } : {}),
      ...(f.sumoVersion ? { sumoVersion: `2.${String(n)}.0` } : {}),
      ...(f.interventionsChecksum
        ? { interventionsChecksum: `sha256:${String(n).repeat(64).slice(0, 64)}` }
        : {}),
    });
  });
  return [baseline, ...candidates];
}

export const worldCaseArbitrary = (
  flagsArb: fc.Arbitrary<WorldFlags> = worldFlagsArbitrary,
  max = 3,
): fc.Arbitrary<{ flags: WorldFlags[]; snaps: RunSnapshot[] }> =>
  fc
    .integer({ min: 1, max })
    .chain((n) =>
      fc.tuple(
        fc.array(flagsArb, { minLength: n, maxLength: n }),
        fc.array(metricDrawArbitrary, { minLength: n + 1, maxLength: n + 1 }),
      ),
    )
    .map(([flags, metrics]) => ({ flags, snaps: buildWorldSnapshots(flags, metrics) }));
