// Task 19.6: the Python writer and the TypeScript verifier agree. The fixtures under
// `fixtures/outputs/<case>/` are LABELLED FAKE output sets written by `simtj_runner.cli local
// --engine fake`; nothing here came from a SUMO simulation.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseContract } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  fsReader,
  loadKeyTree,
  readLocalRun,
  readManifestChecksum,
  readRunInput,
  runOfInput,
} from '../../test/support/fs-outputs.js';
import { makeLifeWorld, seedRun, stateInputFor, taskStop } from '../../test/lifecycle-world.js';
import { runFinalizer } from '../handlers/run-finalizer.js';
import { runFromItem, runKey } from '../store/items.js';
import { verifyRunOutputs } from './verify.js';

const FIXTURES = fileURLToPath(new URL('../../fixtures/outputs/', import.meta.url));
const cases = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.endsWith('-fake'))
  .map((entry) => entry.name);

function load(name: string) {
  const dir = `${FIXTURES}${name}`;
  const files = loadKeyTree(dir);
  const info = readLocalRun(dir);
  const input = readRunInput(files, info.runInputManifestKey);
  return {
    dir,
    files,
    info,
    input,
    run: runOfInput(input),
    checksum: readManifestChecksum(dir),
  };
}

describe('Fake_Engine output fixtures', () => {
  it('has at least one case', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)(
    '%s: verifyRunOutputs accepts it only with allowFakeEngine (16.4, 5.3 to 5.8)',
    async (name) => {
      const c = load(name);
      const base = {
        run: c.run,
        input: c.input,
        expectedManifestChecksum: c.checksum,
        reader: fsReader(c.files),
      };
      const allowed = await verifyRunOutputs({ ...base, allowFakeEngine: true });
      expect(allowed.ok).toBe(true);
      if (allowed.ok) {
        expect(allowed.manifest.sumoVersion).toMatch(/-fake$/);
        expect(allowed.manifest.status).toBe('SUCCEEDED');
      }
      expect(await verifyRunOutputs({ ...base, allowFakeEngine: false })).toMatchObject({
        ok: false,
        check: 'FAKE_ENGINE',
      });
    },
  );

  it.each(cases)(
    '%s: the Run_Finalizer ends SUCCEEDED with the fake switch on and FAILED with it off',
    async (name) => {
      const c = load(name);
      const finalize = async (allowFake: boolean) => {
        const w = makeLifeWorld();
        await seedRun(w, {
          ...c.run,
          status: 'RUNNING',
          resultManifestChecksum: c.checksum as never,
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
            environment: 'test',
          },
          stateInputFor(c.run, { task: taskStop() }),
          allowFake,
        );
        return runFromItem((await w.db.getItem(runKey(c.run.runId))) as never);
      };
      const accepted = await finalize(true);
      expect(accepted.status).toBe('SUCCEEDED');
      expect(accepted.resultManifestS3Key).toBe(`${c.info.outputPrefix}manifest.json`);
      const refused = await finalize(false);
      expect(refused.status).toBe('FAILED');
      expect(refused.failure?.message).toBe('Result check failed: FAKE_ENGINE.');
    },
  );

  it.each(cases)('%s: one flipped byte in any output object is rejected', async (name) => {
    const c = load(name);
    const outputs = [...c.files.keys()].filter((k) => k.startsWith(c.info.outputPrefix));
    expect(outputs.length).toBeGreaterThan(3);
    for (const key of outputs) {
      const files = new Map(c.files);
      const body = c.files.get(key) as Uint8Array;
      files.set(
        key,
        Uint8Array.from(body, (b, i) => (i === 0 ? b ^ 0xff : b)),
      );
      const result = await verifyRunOutputs({
        run: c.run,
        input: c.input,
        expectedManifestChecksum: c.checksum,
        reader: fsReader(files),
        allowFakeEngine: true,
      });
      expect(result.ok, key).toBe(false);
    }
  });
});

// X-08: `baseline-real` is a REAL SUMO 1.28.0 output set (see fixtures/outputs/baseline-real/
// README.md). Its checksums are of that one run: summary.xml and stats.xml hold wall-clock values.
describe('REAL SUMO output fixture (baseline-real)', () => {
  const c = load('baseline-real');
  const verify = (files: Map<string, Uint8Array>, allowFakeEngine = false) =>
    verifyRunOutputs({
      run: c.run,
      input: c.input,
      expectedManifestChecksum: c.checksum,
      reader: fsReader(files),
      allowFakeEngine,
    });

  it('passes verifyRunOutputs with allowFakeEngine=false and is not a fake engine', async () => {
    const result = await verify(c.files);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.sumoVersion).not.toMatch(/-fake$/);
      expect(result.manifest.sumoVersion).toContain('1.28.0');
      expect(result.manifest.status).toBe('SUCCEEDED');
    }
  });

  it('carries trajectoryChunks and a verified edge-metrics.json from the real runner (X-01, X-02)', async () => {
    const result = await verify(c.files);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { manifest } = result;
    expect(manifest.trajectoryChunks).toHaveLength(manifest.trajectoryKeys.length);
    expect(manifest.trajectoryChunks?.at(-1)?.endSimTimeSeconds).toBe(manifest.durationSeconds);
    const key = manifest.edgeMetricsKey as string;
    expect(key.endsWith('/outputs/edge-metrics.json')).toBe(true);
    expect(manifest.artifactChecksums.some((e) => e.s3Key === key)).toBe(true);
    const parsed = parseContract(
      'EdgeMetrics',
      JSON.parse(new TextDecoder().decode(c.files.get(key))),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.networkRevisionId).toBe(manifest.networkRevisionId);
      expect(parsed.value.items.length).toBeGreaterThan(0);
    }
  });
  it('one flipped byte in any output object is rejected', async () => {
    const outputs = [...c.files.keys()].filter((k) => k.startsWith(c.info.outputPrefix));
    expect(outputs.length).toBeGreaterThan(3);
    for (const key of outputs) {
      const files = new Map(c.files);
      const body = c.files.get(key) as Uint8Array;
      files.set(
        key,
        Uint8Array.from(body, (b, i) => (i === 0 ? b ^ 0xff : b)),
      );
      expect((await verify(files)).ok, key).toBe(false);
    }
  });
});
