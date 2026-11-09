// Gate G3 local test (task 19.7; Requirements 9.7, 15.3, 16.2, 16.3). Environment-dependent:
// `pnpm --filter @simtj/simulation test:g3` needs `uv` and the pinned `eclipse-sumo` wheel.
//
// It runs the Python runner in Local_Runner_Mode with REAL SUMO over `fixtures/zona-rio`,
// then checks the outputs with the TypeScript Run_Finalizer logic (`allowFakeEngine: false`).
// Nothing in this file fakes a SUMO result. The bad-patch-set check needs the real
// `@simtj/scenario-engine` validator and FAILS, not skips, when it is unavailable.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResultManifest } from '@simtj/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyRunOutputs } from '../../src/finalize/verify.js';
import { runFinalizer } from '../../src/handlers/run-finalizer.js';
import { runValidator } from '../../src/handlers/run-validator.js';
import { runFromItem, runKey } from '../../src/store/items.js';
import {
  fsReader,
  loadKeyTree,
  readLocalRun,
  readManifestChecksum,
  readRunInput,
  runOfInput,
  type LocalRunInfo,
} from '../support/fs-outputs.js';
import {
  makeLifeWorld,
  seedRun,
  stateInputFor,
  taskStop,
  transitionDeps,
} from '../lifecycle-world.js';
import { ENGINE_BLOCKER, loadRealPatchValidator } from '../support/scenario-engine.js';
import { patchSetBytes, seedZonaRun } from '../support/zona-world.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const DURATION_SECONDS = 3600;
const SEED = 42;

function uv(args: string[]): SpawnSyncReturns<string> {
  const result = spawnSync('uv', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new Error(
      `uv could not be started (${result.error.message}); the G3 test needs uv on PATH`,
    );
  }
  return result;
}
const cli = (args: string[]): SpawnSyncReturns<string> =>
  uv(['run', 'python', '-m', 'simtj_runner.cli', ...args]);

interface Case {
  readonly dir: string;
  readonly outputs: string;
  readonly info: LocalRunInfo;
  readonly exitCode: number | null;
  readonly wallSeconds: number;
  readonly files: Map<string, Uint8Array>;
  readonly manifest: ResultManifest;
}

/** build-inputs then local (engine sumo): the same `execute_run` as the Fargate task. */
function runCase(root: string, name: string, patchSet: string, fixture: string): Case {
  const dir = join(root, name);
  const inputs = join(dir, 'inputs');
  const outputs = join(dir, 'outputs');
  const built = cli([
    'build-inputs',
    '--fixture',
    fixture,
    '--patch-set',
    patchSet,
    '--seed',
    String(SEED),
    '--duration',
    String(DURATION_SECONDS),
    '--out',
    inputs,
  ]);
  if (built.status !== 0) throw new Error(`build-inputs failed (exit ${String(built.status)})`);
  const started = process.hrtime.bigint();
  const ran = cli(['local', '--inputs', inputs, '--out', outputs, '--engine', 'sumo']);
  const wallSeconds = Number(process.hrtime.bigint() - started) / 1e9;
  const info = readLocalRun(inputs);
  // Inputs and outputs share one key layout; merge them into one tree.
  const files = new Map([...loadKeyTree(inputs), ...loadKeyTree(outputs)]);
  const manifestBytes = files.get(`${info.outputPrefix}manifest.json`);
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as ResultManifest;
  return { dir, outputs, info, exitCode: ran.status, wallSeconds, files, manifest };
}

function sizeOf(dir: string): number {
  return readdirSync(dir).reduce((sum, name) => {
    const path = join(dir, name);
    return sum + (statSync(path).isDirectory() ? sizeOf(path) : statSync(path).size);
  }, 0);
}

let baseline: Case;
let candidate: Case;

beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), 'simtj-g3-'));
  baseline = runCase(root, 'baseline', 'EMPTY', 'fixtures/zona-rio');
  // One direction, one signal and one transit operation (16.3). The committed fixture has no
  // transit stops, so the candidate runs over a copy whose roads document has three.
  const derived = join(root, 'fixture-with-transit');
  const made = uv(['run', 'python', join(HERE, 'make_transit_fixture.py'), derived]);
  if (made.status !== 0) throw new Error('could not derive the transit fixture');
  const patch = join(root, 'direction-signal-transit.json');
  writeFileSync(
    patch,
    JSON.stringify({
      schemaVersion: '1.0.0',
      baseNetworkRevisionId: 'net-fixture-zona-rio-v1',
      operations: [
        { opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: '1030992238' },
        {
          opId: 'op-2',
          type: 'SET_SIGNAL_PHASE',
          junctionId: '282878232',
          phaseId: '0',
          durationSeconds: 40,
        },
        {
          opId: 'op-3',
          type: 'UPSERT_TRANSIT_ROUTE',
          routeId: 'osm-route-2',
          mode: 'BUS',
          stopIds: ['stop-b', 'stop-c'],
          headwayMinutes: 15,
        },
      ],
    }),
  );
  candidate = runCase(root, 'candidate', patch, derived);
});

/** The Run_Finalizer over a runner output directory, with the fake-engine switch OFF. */
async function finalize(c: Case) {
  const input = readRunInput(c.files, c.info.runInputManifestKey);
  const run = runOfInput(input, 'RUNNING');
  const w = makeLifeWorld();
  await seedRun(w, {
    ...run,
    resultManifestChecksum: readManifestChecksum(c.dir + '/outputs') as never,
  });
  for (const [key, body] of c.files) w.objects.seed(key, body);
  await runFinalizer(
    {
      db: w.db,
      clock: w.clock,
      events: w.events,
      log: w.log,
      objects: w.objects,
      metrics: w.metrics,
      prices: w.prices,
      environment: 'g3',
    },
    stateInputFor(run, { task: taskStop({ exitCode: c.exitCode }) }),
    false,
  );
  const stored = runFromItem(
    (await w.db.getItem(runKey(run.runId), { consistent: true })) as never,
  );
  return { w, stored, input };
}

describe('G3: Local_Runner_Mode with real SUMO, verified by the TypeScript finalizer', () => {
  it('the Zona Río baseline (empty patch set) exits 0 and is SUCCEEDED with a validated manifest (16.2)', async () => {
    expect(baseline.exitCode).toBe(0);
    const input = readRunInput(baseline.files, baseline.info.runInputManifestKey);
    const verified = await verifyRunOutputs({
      run: runOfInput(input),
      input,
      expectedManifestChecksum: readManifestChecksum(`${baseline.dir}/outputs`),
      reader: fsReader(baseline.files),
      allowFakeEngine: false,
    });
    expect(verified).toMatchObject({ ok: true });
    const { stored } = await finalize(baseline);
    expect(stored.status).toBe('SUCCEEDED');
    expect(stored.resultManifestS3Key).toBe(`${baseline.info.outputPrefix}manifest.json`);
    expect(stored.runFingerprint).toBe(baseline.manifest.runFingerprint);
    // Real SUMO, not the fake engine.
    expect(baseline.manifest.sumoVersion).not.toMatch(/-fake$/);
    expect(baseline.manifest.sumoVersion).toMatch(/^[0-9]+\.[0-9]+\.[0-9]+/);
    expect(baseline.manifest.trajectoryKeys.length).toBeGreaterThan(0);

    // Recorded numbers (not asserted): the baseline run on this machine.
    const outputsBytes = sizeOf(join(baseline.outputs, baseline.info.outputPrefix));
    console.info(
      `G3 baseline: wallSeconds=${baseline.wallSeconds.toFixed(1)} chunks=${String(baseline.manifest.trajectoryKeys.length)} outputBytes=${String(outputsBytes)} sumoVersion=${baseline.manifest.sumoVersion} durationSeconds=${String(DURATION_SECONDS)}`,
    );
  });

  it('a direction, signal and transit patch set also reaches SUCCEEDED (16.2)', async () => {
    expect(candidate.exitCode).toBe(0);
    const { stored } = await finalize(candidate);
    expect(stored.status).toBe('SUCCEEDED');
  });

  it('that run has another runFingerprint and the same network and demand revisions (16.3)', () => {
    expect(candidate.manifest.runFingerprint).not.toBe(baseline.manifest.runFingerprint);
    expect(candidate.manifest.networkRevisionId).toBe(baseline.manifest.networkRevisionId);
    expect(candidate.manifest.demandRevisionId).toBe(baseline.manifest.demandRevisionId);
  });

  it('one correlationId runs through run-input.json, every event record and the manifest (15.3, local path)', async () => {
    const input = readRunInput(baseline.files, baseline.info.runInputManifestKey);
    const events = readFileSync(join(baseline.outputs, 'events.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { correlationId: string });
    expect(events.length).toBeGreaterThan(0);
    const expected = baseline.info.correlationId;
    expect(input.correlationId).toBe(expected);
    expect(baseline.manifest.correlationId).toBe(expected);
    expect(new Set(events.map((e) => e.correlationId))).toEqual(new Set([expected]));
    // The TypeScript side keeps the same ID on the events it publishes.
    const { w } = await finalize(baseline);
    expect(new Set(w.events.events.map((e) => e.event.correlationId))).toEqual(new Set([expected]));
  });

  it('the bad patch set (an edge absent from the network revision) ends FAILED / VALIDATION_FAILED / UNKNOWN_REFERENCE, and no task would start (9.7)', async () => {
    const validator = await loadRealPatchValidator();
    if (validator === undefined) throw new Error(`blocked: ${ENGINE_BLOCKER}`);
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, patchSetBytes('bad-unknown-edge.json'));
    const out = await runValidator(
      { ...transitionDeps(w), objects: w.objects, validator },
      z.state,
    );
    // The SL-4 Choice reads this status; anything but QUEUED ends the execution.
    expect(out).toEqual({ validation: { status: 'FAILED' } });
    const run = runFromItem((await w.db.getItem(runKey(z.run.runId))) as never);
    expect(run.status).toBe('FAILED');
    expect(run.failure).toMatchObject({ category: 'VALIDATION_FAILED', code: 'UNKNOWN_REFERENCE' });
  });
});
