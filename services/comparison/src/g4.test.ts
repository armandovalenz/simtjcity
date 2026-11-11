// Gate G4, service side (task 18.1). The real `handler` runs over the labeled in-memory MetaStore
// and BlobStore, seeded from run fixtures committed under `fixtures/runs/`. No AWS, no SUMO run:
// the fixtures are LABELED FAKES of finished runs on the Zona Rio fixture area, not measurements.
//
// Regenerate the committed fixtures with `UPDATE_G4_FIXTURES=1 pnpm --filter @simtj/comparison test`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseContract } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createHandler } from './handler.js';
import type { RunSnapshot } from './engine/snapshots.js';
import { artifactsFor } from './testing/artifacts.js';
import { fixedSnapshot } from './testing/fixed-snapshots.js';
import { CONTEXT, eventFor, GROUP_OF, SUBS, World } from './testing/world.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const PROJECT = 'prj-fixture-zona-rio';
const NETWORK = 'net-fixture-zona-rio-v1';
const UPDATE = process.env['UPDATE_G4_FIXTURES'] === '1';

const common = { projectId: PROJECT, networkRevisionId: NETWORK } as const;
/** Three finished runs: a baseline, a candidate with a different patch set, and a candidate that used another seed. */
const GENERATED = {
  baseline: fixedSnapshot({ ...common, n: 1 }),
  candidate: fixedSnapshot({
    ...common,
    n: 2,
    scenarioVersionId: 'v000002',
    metrics: {
      meanTravelTimeSeconds: 16,
      meanWaitingTimeSeconds: 24,
      totalDelaySeconds: 25,
      throughputVehicles: 45,
      meanStopCount: 55,
    },
  }),
  'candidate-other-seed': fixedSnapshot({
    ...common,
    n: 3,
    scenarioVersionId: 'v000002',
    seed: 43,
  }),
} as const;
type FixtureName = keyof typeof GENERATED;
const NAMES = Object.keys(GENERATED) as FixtureName[];

const pretty = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function files(name: FixtureName): Record<string, string> {
  const snapshot: RunSnapshot = GENERATED[name];
  const a = artifactsFor(snapshot);
  return {
    'run.json': pretty(a.run),
    'manifest.json': text(a.manifestBytes ?? new Uint8Array()),
    'metrics.json': text(a.metricsBytes ?? new Uint8Array()),
    'version.json': pretty(snapshot.version),
  };
}

if (UPDATE) {
  for (const name of NAMES) {
    for (const [file, body] of Object.entries(files(name))) {
      const path = join(ROOT, 'runs', name, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body);
    }
  }
}

function load(name: FixtureName): RunSnapshot {
  const read = (file: string): unknown =>
    JSON.parse(readFileSync(join(ROOT, 'runs', name, file), 'utf8')) as unknown;
  const run = parseContract('Run', read('run.json'));
  const manifest = parseContract('ResultManifest', read('manifest.json'));
  const metrics = parseContract('RunMetrics', read('metrics.json'));
  const version = parseContract('ScenarioVersion', read('version.json'));
  if (!run.ok || !manifest.ok || !metrics.ok || !version.ok) {
    throw new Error(`G4 fixture ${name} does not parse`);
  }
  return {
    run: run.value,
    manifest: manifest.value,
    metrics: metrics.value,
    metricsChecksum: GENERATED[name].metricsChecksum,
    version: version.value,
  };
}

function seededWorld(): World {
  const w = new World();
  w.seedProject(PROJECT);
  w.seedMember(PROJECT, SUBS.runner);
  for (const name of NAMES) w.seedSnapshot(load(name));
  return w;
}

const post = (body: Record<string, unknown>) =>
  eventFor('POST /comparisons', {
    body,
    sub: SUBS.runner,
    groups: [GROUP_OF['simtj-scenario-runner']],
    headers: { 'X-Correlation-Id': '00000000-0000-4000-8000-0000000000c1' },
  });

const baselineRunId = GENERATED.baseline.run.runId;
const candidateRunId = GENERATED.candidate.run.runId;
const otherSeedRunId = GENERATED['candidate-other-seed'].run.runId;

function responseFile(name: string): string {
  return join(ROOT, 'responses', name);
}
function checkOrWrite(name: string, body: string): string {
  if (UPDATE) {
    mkdirSync(dirname(responseFile(name)), { recursive: true });
    writeFileSync(responseFile(name), body);
  }
  return readFileSync(responseFile(name), 'utf8');
}

describe('Feature: scenario-comparison', () => {
  describe('Gate G4 (service, committed run fixtures, in-memory stores)', () => {
    it('the committed run fixtures equal what the generator produces', () => {
      for (const name of NAMES) {
        for (const [file, body] of Object.entries(files(name))) {
          expect(readFileSync(join(ROOT, 'runs', name, file), 'utf8'), `${name}/${file}`).toBe(
            body,
          );
        }
      }
    });

    it('a comparable pair returns 201 with 5 deltas and an outcome on each (3.5, 5.1, 7.2)', async () => {
      const w = seededWorld();
      const res = await createHandler(w.ports())(
        post({ projectId: PROJECT, baselineRunId, comparisonRunIds: [candidateRunId] }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body) as {
        comparable: boolean;
        deltas: { metric: string; outcome: string }[];
        mismatches: unknown[];
      };
      expect(body.comparable).toBe(true);
      expect(body.mismatches).toEqual([]);
      expect(body.deltas.map((d) => d.metric)).toEqual([
        'meanTravelTimeSeconds',
        'meanWaitingTimeSeconds',
        'totalDelaySeconds',
        'throughputVehicles',
        'meanStopCount',
      ]);
      expect(
        body.deltas.every((d) => ['IMPROVED', 'REGRESSED', 'UNCHANGED'].includes(d.outcome)),
      ).toBe(true);
      expect(res.body).toBe(checkOrWrite('comparable-201.json', res.body));
      expect(parseContract('ComparisonResult', JSON.parse(res.body)).ok).toBe(true);
    });

    it('a pair with a different seed is stored with comparable false, a seed mismatch and no deltas (8.1)', async () => {
      const w = seededWorld();
      const res = await createHandler(w.ports())(
        post({ projectId: PROJECT, baselineRunId, comparisonRunIds: [otherSeedRunId] }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body) as {
        comparable: boolean;
        deltas: unknown[];
        mismatches: { field: string; runId: string }[];
      };
      expect(body.comparable).toBe(false);
      expect(body.deltas).toEqual([]);
      expect(body.mismatches).toEqual([
        expect.objectContaining({ field: 'seed', runId: otherSeedRunId }),
      ]);
      expect(res.body).toBe(checkOrWrite('incomparable-seed-201.json', res.body));
    });

    it('the same pair with requireComparable true returns 409 and writes nothing (3.9, 3.10, 6.4)', async () => {
      const w = seededWorld();
      const putsBefore = w.blobs.putLog.length;
      const res = await createHandler(w.ports())(
        post({
          projectId: PROJECT,
          baselineRunId,
          comparisonRunIds: [otherSeedRunId],
          requireComparable: true,
        }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(409);
      expect((JSON.parse(res.body) as { code: string }).code).toBe('INCOMPARABLE_RUNS');
      expect(w.blobs.putLog.length).toBe(putsBefore);
      expect(w.meta.callLog.some((c) => c.op === 'putPointerIfProjectActive')).toBe(false);
    });
  });
});
