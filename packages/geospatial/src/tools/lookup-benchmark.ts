// Spatial_Lookup benchmark (task 9.8, Requirement 21.2).
// Usage: pnpm --filter @simtj/geospatial build && node packages/geospatial/dist/tools/lookup-benchmark.js
// 10,000 generated points (fixed seed) against the reference Feature_Index; prints p50, p95 and
// Feature_Index bytes with a machine description. Numbers are observations, not targets.
import { readFileSync, statSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { FeatureIndex } from '../feature-index.js';
import { ZONA_RIO_FIXTURE_DIR } from '../fixtures.js';
import { lookupFeature } from '../spatial-lookup.js';

const POINTS = 10_000;
const SEED = 20261031;
const TOLERANCE_METERS = 15;
const WARMUP = 500;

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

function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] as number;
}

const path = join(ZONA_RIO_FIXTURE_DIR, 'reference', 'feature-index.json');
const bytes = statSync(path).size;
const loadStart = performance.now();
const index = JSON.parse(readFileSync(path, 'utf8')) as FeatureIndex;
const loadMs = performance.now() - loadStart;

const [minLon, minLat, maxLon, maxLat] = index.bboxWgs84;
const random = mulberry32(SEED);
const points = Array.from({ length: POINTS }, (): [number, number] => [
  minLon + random() * (maxLon - minLon),
  minLat + random() * (maxLat - minLat),
]);

for (let i = 0; i < WARMUP; i += 1)
  lookupFeature(index, points[i % POINTS] as [number, number], TOLERANCE_METERS);

const durations: number[] = [];
let matches = 0;
for (const point of points) {
  const start = performance.now();
  const result = lookupFeature(index, point, TOLERANCE_METERS);
  durations.push(performance.now() - start);
  if (result.ok && result.match !== null) matches += 1;
}
durations.sort((a, b) => a - b);

const cpu = cpus()[0];
console.log(
  JSON.stringify(
    {
      machine: {
        cpu: cpu?.model ?? 'unknown',
        logicalCores: cpus().length,
        memoryGiB: Math.round(totalmem() / 2 ** 30),
        os: `${platform()} ${release()} ${arch()}`,
        node: process.version,
      },
      networkRevisionId: index.networkRevisionId,
      points: POINTS,
      seed: SEED,
      toleranceMeters: TOLERANCE_METERS,
      warmupLookups: WARMUP,
      pointsWithMatch: matches,
      featureIndexBytes: bytes,
      featureIndexParseMs: Number(loadMs.toFixed(1)),
      p50Ms: Number(percentile(durations, 50).toFixed(4)),
      p95Ms: Number(percentile(durations, 95).toFixed(4)),
      maxMs: Number((durations[durations.length - 1] as number).toFixed(4)),
    },
    null,
    2,
  ),
);
