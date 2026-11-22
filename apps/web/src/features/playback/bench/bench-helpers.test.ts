// Benchmark helper example tests (task 22.3, requirements 6.2, 6.4).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, inflateSync } from 'node:zlib';
import { parseContract } from '@simtj/contracts';
import { decodeChunk } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { encodeTerrainRgb, syntheticElevation, tileToLngLat } from '../testing/synthetic-elevation';
import { demTileJson, demTilePng, BENCH_DEM_TILE_SIZE } from './dem-tiles';
import {
  evaluateReplay2dHypotheses,
  formatReplay2dReport,
  summarizeReplay2d,
  type Replay2dMeasurement,
  evaluateHypotheses,
  formatReport,
  frameStats,
  isSoftwareRenderer,
  summarize,
  type Environment,
  type Measurement,
} from './report';
import {
  BENCH_SEED,
  generateBenchFixture,
  loadTemplateManifest,
  loadZonaRioRoads,
  writeBenchFixture,
} from './synthetic-fixture';

const roads = loadZonaRioRoads();
const template = loadTemplateManifest();
const make = (vehicles: 100 | 300 | 1000 | 5000, seed = BENCH_SEED) =>
  generateBenchFixture({ vehicles, seed, roads, templateManifest: template });

describe('Feature: 3d-playback, benchmark fixture', () => {
  it('the same seed gives byte-identical chunks and checksums (6.2)', () => {
    const a = make(100);
    const b = make(100);
    expect(a.chunks.map((c) => c.checksum)).toEqual(b.chunks.map((c) => c.checksum));
    for (let i = 0; i < a.chunks.length; i += 1) {
      expect(a.chunks[i]?.bytes.equals(b.chunks[i]?.bytes as Buffer)).toBe(true);
    }
    expect(make(100, BENCH_SEED + 1).chunks[0]?.checksum).not.toBe(a.chunks[0]?.checksum);
  });

  it.each([100, 300] as const)(
    '%i vehicles are concurrent in every frame and decode (6.1)',
    (n) => {
      const f = make(n);
      expect(f.label).toContain('SYNTHETIC');
      expect(f.durationSeconds).toBe(120);
      expect(f.chunks).toHaveLength(2);
      for (const chunk of f.chunks) {
        const json: unknown = JSON.parse(gunzipSync(chunk.bytes).toString('utf8'));
        const decoded = decodeChunk(json, f.runId);
        expect(decoded.ok).toBe(true);
        if (!decoded.ok) continue;
        expect(decoded.chunk.tracks).toHaveLength(n);
        expect(decoded.unknownVehicleTypes.size).toBe(0);
        // every vehicle has a frame at every sample second of its chunk
        const seconds = chunk.document.endSimTimeSeconds - chunk.document.startSimTimeSeconds;
        expect(chunk.document.vehicles.every((v) => v.frames.length === seconds)).toBe(true);
      }
      // checksum matches the manifest entry
      const entries = f.manifest['artifactChecksums'] as Array<{ s3Key: string; checksum: string }>;
      for (const chunk of f.chunks) {
        expect(entries.find((e) => e.s3Key === chunk.key)?.checksum).toBe(chunk.checksum);
      }
    },
  );

  it('the manifest is contract-valid and says it is not SUMO output', () => {
    const f = make(100);
    const parsed = parseContract('ResultManifest', f.manifest);
    expect(parsed.ok ? 'ok' : JSON.stringify(parsed.issues)).toBe('ok');
    expect(String(f.manifest['sumoVersion'])).toContain('synthetic');
    expect(f.runId).toContain('synthetic');
  });

  it('an invalid chunk is rejected by the decoder (invalid input)', () => {
    const f = make(100);
    const broken = { ...f.chunks[0]?.document, vehicles: 'none' };
    const decoded = decodeChunk(broken, f.runId);
    expect(decoded.ok).toBe(false);
  });

  it('writes the chunks, the manifest and a label to a temporary directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'simtj-bench-test-'));
    try {
      writeBenchFixture(make(100), dir);
      expect(readdirSync(dir).sort()).toEqual([
        'README.txt',
        'chunk-0001.json.gz',
        'chunk-0002.json.gz',
        'manifest.json',
      ]);
      expect(readFileSync(join(dir, 'README.txt'), 'utf8')).toContain('SYNTHETIC');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Feature: 3d-playback, benchmark DEM tiles', () => {
  it('serves a decodable Terrain-RGB PNG of the synthetic surface', () => {
    const png = demTilePng(11, 356, 832);
    expect(
      png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true);
    // collect IDAT
    const idat: Buffer[] = [];
    let width = 0;
    for (let at = 8; at < png.length;) {
      const length = png.readUInt32BE(at);
      const type = png.subarray(at + 4, at + 8).toString('ascii');
      const data = png.subarray(at + 8, at + 8 + length);
      if (type === 'IHDR') width = data.readUInt32BE(0);
      if (type === 'IDAT') idat.push(data);
      at += 12 + length;
    }
    expect(width).toBe(BENCH_DEM_TILE_SIZE);
    const raw = inflateSync(Buffer.concat(idat));
    expect(raw.length).toBe((BENCH_DEM_TILE_SIZE * 3 + 1) * BENCH_DEM_TILE_SIZE);
    const [lon, lat] = tileToLngLat(
      356 + 0.5 / BENCH_DEM_TILE_SIZE,
      832 + 0.5 / BENCH_DEM_TILE_SIZE,
      11,
    );
    expect([...raw.subarray(1, 4)]).toEqual(encodeTerrainRgb(syntheticElevation(lon, lat)));
    expect(demTileJson('https://x.invalid/dem')['encoding']).toBe('mapbox');
  });
});

const ENV: Environment = {
  machine: 'test machine',
  cpu: 'test cpu',
  ramGiB: 16,
  os: 'test os',
  browser: 'Chromium test',
  webglRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M-test, Unspecified Version)',
  viewport: '1920x1080',
  devicePixelRatio: 1,
  commit: 'abc1234',
  date: '2026-11-11',
  command: 'pnpm --filter @simtj/web bench:playback',
  fixtureSource: 'synthetic (labeled)',
};

function measurement(over: Partial<Measurement> = {}): Measurement {
  // nine 10 ms frames and one 50 ms frame
  const stamps = [0];
  for (const gap of [10, 10, 10, 10, 10, 10, 10, 10, 10, 50])
    stamps.push((stamps.at(-1) as number) + gap);
  return {
    source: 'synthetic-300',
    vehiclesTarget: 300,
    terrain: 'off',
    frameTimestampsMs: stamps,
    heapBytes: [10 * 1024 * 1024, 30 * 1024 * 1024],
    firstChunkLatencyMs: 800,
    decodeMs: [40, 90],
    vehiclesShown: { min: 300, max: 300 },
    ...over,
  };
}

describe('Feature: 3d-playback, benchmark report', () => {
  it('computes fps p50 from the median frame time and fps p5 from the 95th percentile (6.2)', () => {
    const s = frameStats(measurement().frameTimestampsMs);
    expect(s.frames).toBe(10);
    expect(s.frameMsMedian).toBe(10);
    expect(s.fpsP50).toBe(100);
    // p95 of [10 x 9, 50] by linear interpolation: 10 + 0.55 * 40 = 32 ms
    expect(s.frameMsP95).toBeCloseTo(32, 10);
    expect(s.fpsP5).toBeCloseTo(31.25, 10);
  });

  it('no frames give no fps instead of a made-up number', () => {
    const s = frameStats([]);
    expect(s.fpsP50).toBeNull();
    expect(s.fpsP5).toBeNull();
    expect(frameStats([5]).fpsP50).toBeNull();
  });

  it('a missing heap is "not available"', () => {
    const text = formatReport([summarize(measurement({ heapBytes: [] }))], ENV);
    expect(text).toContain('not available');
    expect(summarize(measurement({ heapBytes: [] })).heapPeakMiB).toBeNull();
    expect(summarize(measurement()).heapPeakMiB).toBe(30);
  });

  it('a hypothesis without a number is "not measured", never "met" (6.4)', () => {
    const none = summarize(
      measurement({ frameTimestampsMs: [], firstChunkLatencyMs: null, decodeMs: [] }),
    );
    const results = evaluateHypotheses([none], ENV);
    expect(results.every((r) => r.status === 'not measured')).toBe(true);
    expect(evaluateHypotheses([], ENV).every((r) => r.status === 'not measured')).toBe(true);
  });

  it('on a software renderer every hypothesis stays "not measured" even with numbers', () => {
    const software = {
      ...ENV,
      webglRenderer:
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
    };
    expect(isSoftwareRenderer(software.webglRenderer)).toBe(true);
    expect(isSoftwareRenderer('')).toBe(true);
    expect(isSoftwareRenderer(ENV.webglRenderer)).toBe(false);
    const results = evaluateHypotheses([summarize(measurement())], software);
    expect(results.every((r) => r.status === 'not measured')).toBe(true);
    expect(results[0]?.evidence).toContain('software WebGL renderer');
    const text = formatReport([summarize(measurement())], software);
    expect(text).toContain('NOT GPU numbers');
  });

  it('on a GPU renderer a recorded number decides met or not met', () => {
    const row = summarize(measurement());
    const byName = Object.fromEntries(
      evaluateHypotheses([row], ENV).map((r) => [r.name, r.status]),
    );
    expect(byName['fps p50 >= 30 at 300 vehicles']).toBe('met');
    expect(byName['fps p5 >= 20 at 300 vehicles']).toBe('met');
    expect(byName['first chunk <= 3 s']).toBe('met');
    expect(byName['decode <= 200 ms per chunk (A-07)']).toBe('met');
    const slow = summarize(measurement({ firstChunkLatencyMs: 4000, decodeMs: [250] }));
    const slowByName = Object.fromEntries(
      evaluateHypotheses([slow], ENV).map((r) => [r.name, r.status]),
    );
    expect(slowByName['first chunk <= 3 s']).toBe('not met');
    expect(slowByName['decode <= 200 ms per chunk (A-07)']).toBe('not met');
  });

  it('adds the pedestrian column and a separate hypothesis for pedestrians on (23.18, A-33)', () => {
    const off = summarize(measurement());
    const on = summarize(measurement({ pedestrians: 'on', pedestrianCount: 300 }));
    const text = formatReport([off, on], ENV);
    expect(text).toContain('| Pedestrians |');
    expect(text).toContain('| off |');
    expect(text).toContain('on (300 figures)');
    const names = evaluateHypotheses([off, on], ENV).map((r) => r.name);
    expect(names).toContain(
      'fps p50 >= 30 and p5 >= 20 at 300 vehicles with pedestrians on (A-33)',
    );
  });
  it('adds a Models column: boxes for older rows, models when recorded (24, 25)', () => {
    const older = summarize(measurement());
    const withModels = summarize(
      measurement({ models: 'models', pedestrians: 'on', pedestrianCount: 600 }),
    );
    const text = formatReport([older, withModels], ENV);
    expect(text).toContain('| Models |');
    expect(text).toMatch(/\| boxes \|/);
    expect(text).toMatch(/on \(600 figures\) \| models \|/);
  });
  it('without a pedestrians-on row the A-33 hypothesis stays "not measured", never met (6.4)', () => {
    const byName = Object.fromEntries(
      evaluateHypotheses([summarize(measurement())], ENV).map((r) => [r.name, r.status]),
    );
    expect(byName['fps p50 >= 30 and p5 >= 20 at 300 vehicles with pedestrians on (A-33)']).toBe(
      'not measured',
    );
    // The vehicle-only hypotheses are decided by the pedestrians-off rows alone.
    const slowOn = summarize(
      measurement({
        pedestrians: 'on',
        frameTimestampsMs: [0, 100, 200, 300],
      }),
    );
    const mixed = Object.fromEntries(
      evaluateHypotheses([summarize(measurement()), slowOn], ENV).map((r) => [r.name, r.status]),
    );
    expect(mixed['fps p50 >= 30 at 300 vehicles']).toBe('met');
    expect(mixed['fps p50 >= 30 and p5 >= 20 at 300 vehicles with pedestrians on (A-33)']).toBe(
      'not met',
    );
  });
});

describe('Feature: 3d-playback, Replay 2D benchmark helpers (task 34.1)', () => {
  it.each([1000, 5000] as const)(
    '%i vehicles: the same seed gives byte-identical chunks (20.6)',
    (n) => {
      const a = make(n);
      const b = make(n);
      expect(a.label).toContain('SYNTHETIC');
      expect(a.chunks.map((c) => c.checksum)).toEqual(b.chunks.map((c) => c.checksum));
      expect(a.chunks[0]?.document.vehicles).toHaveLength(n);
    },
    60_000,
  );
  const m2d = (
    vehicles: number,
    mode: 'icon' | 'circle',
    frameMs: number,
    updateMs: readonly number[],
  ): Replay2dMeasurement => ({
    source: `synthetic-${String(vehicles)}`,
    vehiclesTarget: vehicles,
    terrain: 'off',
    mode,
    frameTimestampsMs: Array.from({ length: 50 }, (_, i) => i * frameMs),
    heapBytes: [],
    firstChunkLatencyMs: 100,
    decodeMs: [],
    vehiclesShown: null,
    updateMs,
  });
  it('computes the update time p50 and p95 and keeps the mode', () => {
    const row = summarizeReplay2d(m2d(1000, 'icon', 16, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(row.mode).toBe('icon');
    expect(row.updateMsP50).toBeCloseTo(5.5, 5);
    expect(row.updateMsP95).toBeCloseTo(9.55, 5);
  });
  it('no update times give no number instead of a made-up one', () => {
    expect(summarizeReplay2d(m2d(1000, 'icon', 16, [])).updateMsP50).toBeNull();
  });
  it('a hypothesis without a number is "not measured" (20.5)', () => {
    for (const h of evaluateReplay2dHypotheses([], { webglRenderer: 'NVIDIA GeForce' })) {
      expect(h.status).toBe('not measured');
    }
  });
  it('on a software renderer every Replay 2D hypothesis stays "not measured"', () => {
    const rows = [
      summarizeReplay2d(m2d(1000, 'icon', 16, [1])),
      summarizeReplay2d(m2d(5000, 'circle', 16, [1])),
    ];
    for (const h of evaluateReplay2dHypotheses(rows, { webglRenderer: 'SwiftShader' })) {
      expect(h.status).toBe('not measured');
    }
  });
  it('on a GPU renderer a recorded number decides met or not met', () => {
    const rows = [
      summarizeReplay2d(m2d(1000, 'icon', 16, [1])),
      summarizeReplay2d(m2d(5000, 'circle', 100, [1])),
    ];
    const result = evaluateReplay2dHypotheses(rows, { webglRenderer: 'Apple M5' });
    expect(result.map((h) => h.status)).toEqual(['met', 'met', 'not met']);
  });
  it('the report prints both modes and the update columns', () => {
    const text = formatReplay2dReport([summarizeReplay2d(m2d(1000, 'icon', 16, [2]))], {
      ...ENV,
      webglRenderer: 'SwiftShader',
    });
    expect(text).toContain('| 1000 | icon |');
    expect(text).toContain('Update p95');
    expect(text).toContain('NOT GPU numbers');
  });
});
