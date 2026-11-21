// Benchmark fixture generator (task 22.2, requirements 6.1, 6.2, 6.4, 14.19). Deterministic, seeded,
// contract-shaped trajectory chunks of 100 or 300 concurrent vehicles that drive along the committed
// Zona Río roads fixture polylines. SYNTHETIC: these are not SUMO results and not observed traffic.
// The run id, the vehicle ids and the manifest `sumoVersion` all say so. Written to a temporary
// directory by the benchmark, never committed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

export const BENCH_SEED = 20261031;
export const BENCH_DURATION_SECONDS = 120;
export const BENCH_SAMPLE_SECONDS = 1;
/** Frames per chunk window: two chunks of 60 s, so the benchmark also crosses a chunk boundary. */
export const BENCH_CHUNK_SECONDS = 60;

/** Fixed, assumed class mix (percent). Not observed and not a D-14 default: D-14 sets no shares. */
export const BENCH_CLASS_MIX: ReadonlyArray<readonly [string, number]> = [
  ['passenger', 62],
  ['taxi', 10],
  ['delivery', 8],
  ['motorcycle', 6],
  ['truck', 6],
  ['coach', 4],
  ['trailer', 2],
  ['bicycle', 2],
];

export type Position = readonly [longitude: number, latitude: number];

export interface RoadLine {
  readonly id: string;
  readonly coordinates: readonly Position[];
}

export interface BenchChunk {
  readonly index: number;
  readonly key: string;
  readonly bytes: Buffer;
  readonly checksum: string;
  readonly document: TrajectoryChunkDocument;
}

export interface TrajectoryChunkDocument {
  schemaVersion: string;
  runId: string;
  chunkIndex: number;
  sampleIntervalSeconds: number;
  startSimTimeSeconds: number;
  endSimTimeSeconds: number;
  vehicles: Array<{
    vehicleId: string;
    vehicleType: string;
    frames: Array<[number, number, number, number, number]>;
  }>;
}

export interface BenchFixture {
  readonly vehicles: number;
  readonly seed: number;
  readonly runId: string;
  readonly durationSeconds: number;
  readonly chunks: readonly BenchChunk[];
  readonly manifest: Record<string, unknown>;
  /** Conspicuous label carried by every artifact of this fixture. */
  readonly label: 'SYNTHETIC BENCHMARK FIXTURE: not SUMO output, not observed traffic';
}

const METRES_PER_DEGREE = 111_319.49;

/** Deterministic PRNG (mulberry32): the same seed always yields the same sequence. */
export function createRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function segmentMeters(a: Position, b: Position): number {
  const cos = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * METRES_PER_DEGREE * cos, (b[1] - a[1]) * METRES_PER_DEGREE);
}

export function lineLengthMeters(line: readonly Position[]): number {
  let total = 0;
  for (let i = 0; i + 1 < line.length; i += 1) {
    total += segmentMeters(line[i] as Position, line[i + 1] as Position);
  }
  return total;
}

/** Position and compass heading (degrees clockwise from north) at `distance` metres along `line`. */
export function pointAlong(
  line: readonly Position[],
  distance: number,
): { position: Position; headingDeg: number } {
  let remaining = distance;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i] as Position;
    const b = line[i + 1] as Position;
    const length = segmentMeters(a, b);
    if (remaining <= length || i + 2 === line.length) {
      const u = length === 0 ? 0 : Math.min(1, remaining / length);
      const cos = Math.cos((a[1] * Math.PI) / 180);
      const east = (b[0] - a[0]) * cos;
      const north = b[1] - a[1];
      const heading = (Math.atan2(east, north) * 180) / Math.PI;
      return {
        position: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
        headingDeg: (heading + 360) % 360,
      };
    }
    remaining -= length;
  }
  return { position: line[0] as Position, headingDeg: 0 };
}

/** Folds a travelled distance into `[0, length]`, bouncing at both ends (continuous motion). */
function bounce(travelled: number, length: number): { along: number; forward: boolean } {
  const cycle = 2 * length;
  const m = ((travelled % cycle) + cycle) % cycle;
  return m <= length ? { along: m, forward: true } : { along: cycle - m, forward: false };
}

/** Walks up from `start` to the directory holding `pnpm-workspace.yaml`. */
export function findRepoRoot(start: string = process.cwd()): string {
  let dir = start;
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`no pnpm-workspace.yaml above ${start}`);
    dir = parent;
  }
  return dir;
}

/** The Zona Río roads fixture (read only): vehicle-allowed LineStrings of at least 80 m. */
export function loadZonaRioRoads(root: string = findRepoRoot()): RoadLine[] {
  const text = readFileSync(join(root, 'fixtures/zona-rio/reference/roads.geojson'), 'utf8');
  const collection = JSON.parse(text) as {
    features: Array<{
      id: string;
      geometry: { type: string; coordinates: Position[] };
      properties: { allowsVehicles?: boolean; kind?: string };
    }>;
  };
  return collection.features
    .filter(
      (f) =>
        f.properties.kind === 'edge' &&
        f.properties.allowsVehicles === true &&
        f.geometry.type === 'LineString' &&
        lineLengthMeters(f.geometry.coordinates) >= 80,
    )
    .map((f) => ({ id: f.id, coordinates: f.geometry.coordinates }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The real baseline manifest (read only), used as the structural template of the bench manifest. */
export function loadTemplateManifest(root: string = findRepoRoot()): Record<string, unknown> {
  const dir =
    'services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs';
  return JSON.parse(readFileSync(join(root, dir, 'manifest.json'), 'utf8')) as Record<
    string,
    unknown
  >;
}

const TEMPLATE_RUN_ID = 'run-local-42-d6864ce0';

function pickClass(r: number): string {
  let acc = 0;
  for (const [name, share] of BENCH_CLASS_MIX) {
    acc += share;
    if (r * 100 < acc) return name;
  }
  return 'passenger';
}

const round = (value: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

export interface GenerateOptions {
  vehicles: 100 | 300 | 1000 | 5000;
  seed: number;
  roads?: readonly RoadLine[];
  templateManifest?: Record<string, unknown>;
}

export function generateBenchFixture(o: GenerateOptions): BenchFixture {
  const roads = o.roads ?? loadZonaRioRoads();
  if (roads.length === 0) throw new Error('the roads fixture has no usable edge');
  const random = createRandom(o.seed);
  const runId = `run-bench-synthetic-${String(o.vehicles)}`;
  const specs = Array.from({ length: o.vehicles }, (_, i) => {
    const road = roads[Math.floor(random() * roads.length)] as RoadLine;
    return {
      vehicleId: `synthetic_${String(i).padStart(4, '0')}`,
      vehicleType: pickClass(random()),
      road,
      length: lineLengthMeters(road.coordinates),
      speed: 6 + random() * 8,
      offset: random() * 400,
    };
  });
  const chunkCount = Math.ceil(BENCH_DURATION_SECONDS / BENCH_CHUNK_SECONDS);
  const chunks: BenchChunk[] = [];
  for (let c = 0; c < chunkCount; c += 1) {
    const start = c * BENCH_CHUNK_SECONDS;
    const last = c === chunkCount - 1;
    const end = last ? BENCH_DURATION_SECONDS + BENCH_SAMPLE_SECONDS : start + BENCH_CHUNK_SECONDS;
    const vehicles = specs.map((s) => {
      const frames: Array<[number, number, number, number, number]> = [];
      for (let t = start; t < end; t += BENCH_SAMPLE_SECONDS) {
        const { along, forward } = bounce(s.offset + s.speed * t, s.length);
        const at = pointAlong(s.road.coordinates, along);
        const heading = forward ? at.headingDeg : (at.headingDeg + 180) % 360;
        frames.push([
          t,
          round(at.position[0], 7),
          round(at.position[1], 7),
          round(s.speed, 2),
          round(heading, 2),
        ]);
      }
      return { vehicleId: s.vehicleId, vehicleType: s.vehicleType, frames };
    });
    const document: TrajectoryChunkDocument = {
      schemaVersion: '1.0.0',
      runId,
      chunkIndex: c + 1,
      sampleIntervalSeconds: BENCH_SAMPLE_SECONDS,
      startSimTimeSeconds: start,
      endSimTimeSeconds: end,
      vehicles,
    };
    // Fixed key order and no whitespace, then gzip (header time 0): the same input gives the same bytes.
    const bytes = gzipSync(Buffer.from(JSON.stringify(document), 'utf8'), { level: 6 });
    chunks.push({
      index: c + 1,
      key: `projects/prj-fixture-zona-rio/runs/${runId}/outputs/trajectories-${String(c + 1).padStart(4, '0')}.json.gz`,
      bytes,
      checksum: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      document,
    });
  }
  const template = o.templateManifest ?? loadTemplateManifest();
  const rekey = (value: string): string => value.replaceAll(TEMPLATE_RUN_ID, runId);
  const trajectoryKeys = chunks.map((c) => c.key);
  // The synthetic fixture has no per-edge metrics: the template's `edgeMetricsKey` and its checksum
  // entry (both keyed to the real run) are dropped, or the manifest would fail its own contract.
  const templateWithoutEdgeMetrics = { ...template };
  delete templateWithoutEdgeMetrics['edgeMetricsKey'];
  const manifest: Record<string, unknown> = {
    ...templateWithoutEdgeMetrics,
    runId,
    durationSeconds: BENCH_DURATION_SECONDS,
    sumoVersion: '1.28.0-bench-synthetic',
    trajectoryKeys,
    // One range per key (X-01); the template's single range belongs to the real run's one chunk.
    trajectoryChunks: chunks.map((c, i) => ({
      chunkIndex: i + 1,
      startSimTimeSeconds: c.document.startSimTimeSeconds,
      endSimTimeSeconds: Math.min(c.document.endSimTimeSeconds, BENCH_DURATION_SECONDS),
    })),
    candidateIdMapKey: rekey(String(template['candidateIdMapKey'])),
    metricsKey: rekey(String(template['metricsKey'])),
    artifactChecksums: [
      ...(template['artifactChecksums'] as Array<{ s3Key: string; checksum: string }>)
        .filter(
          (a) => !a.s3Key.includes('trajectories-') && !a.s3Key.endsWith('/edge-metrics.json'),
        )
        .map((a) => ({ s3Key: rekey(a.s3Key), checksum: a.checksum })),
      ...chunks.map((c) => ({ s3Key: c.key, checksum: c.checksum })),
    ].sort((a, b) => (a.s3Key < b.s3Key ? -1 : 1)),
    vehicleCounts: {
      arrived: 0,
      arrivedTransitBuses: 0,
      inserted: o.vehicles,
      running: o.vehicles,
      waiting: 0,
    },
  };
  return {
    vehicles: o.vehicles,
    seed: o.seed,
    runId,
    durationSeconds: BENCH_DURATION_SECONDS,
    chunks,
    manifest,
    label: 'SYNTHETIC BENCHMARK FIXTURE: not SUMO output, not observed traffic',
  };
}

/** Writes the chunks and the manifest to `dir` (a temporary directory chosen by the caller). */
export function writeBenchFixture(fixture: BenchFixture, dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const chunk of fixture.chunks) {
    const path = join(dir, `chunk-${String(chunk.index).padStart(4, '0')}.json.gz`);
    writeFileSync(path, chunk.bytes);
    written.push(path);
  }
  const manifestPath = join(dir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(fixture.manifest, null, 2));
  written.push(manifestPath);
  const readme = join(dir, 'README.txt');
  writeFileSync(
    readme,
    `${fixture.label}\nseed ${String(fixture.seed)}, ${String(fixture.vehicles)} vehicles\n`,
  );
  written.push(readme);
  return written;
}
