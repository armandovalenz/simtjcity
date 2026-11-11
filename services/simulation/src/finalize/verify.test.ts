import { runInputKey, sha256Hex, type Run } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildOutputSet,
  mapReader,
  outputSetSpecArb,
  type OutputSet,
  type OutputSetSpec,
} from '../../test/support/output-set.js';
import { makeLifeWorld, seedRun, stateInputFor, taskStop } from '../../test/lifecycle-world.js';
import { runFinalizer } from '../handlers/run-finalizer.js';
import { runFromItem, runKey } from '../store/items.js';
import { verifyRunOutputs, type VerifyResult } from './verify.js';

const SPEC: OutputSetSpec = {
  seed: 7,
  durationSeconds: 300,
  chunkCount: 3,
  extras: [
    { name: 'stats.xml', body: '<statistics/>' },
    { name: 'run.sumocfg', body: '<configuration/>' },
  ],
  metricValues: [1, 2, 3, 4, 5],
  configSeed: 9,
  interventionsSeed: 2,
  unroutable: true,
};

const verify = (
  set: OutputSet,
  files: ReadonlyMap<string, Uint8Array>,
  allowFake = true,
): Promise<VerifyResult> =>
  verifyRunOutputs({
    run: set.run,
    input: set.input,
    expectedManifestChecksum: set.manifestChecksum,
    reader: mapReader(files),
    allowFakeEngine: allowFake,
  });

const mutate = (
  files: ReadonlyMap<string, Uint8Array>,
  key: string,
  change: (body: Uint8Array) => Uint8Array,
): Map<string, Uint8Array> => {
  const next = new Map(files);
  next.set(key, change(files.get(key) as Uint8Array));
  return next;
};

describe('verifyRunOutputs', () => {
  it('accepts a valid output set and returns its manifest and fingerprint (happy path)', async () => {
    const set = buildOutputSet(SPEC);
    const result = await verify(set, set.files);
    expect(result).toMatchObject({ ok: true, fingerprint: set.manifest.runFingerprint });
  });

  it('MANIFEST_MISSING when manifest.json is absent', async () => {
    const set = buildOutputSet(SPEC);
    const files = new Map(set.files);
    files.delete(set.manifestKey);
    expect(await verify(set, files)).toMatchObject({ ok: false, check: 'MANIFEST_MISSING' });
  });

  it('MANIFEST_CHECKSUM when the recorded checksum is absent or different (SL-9)', async () => {
    const set = buildOutputSet(SPEC);
    const none = await verifyRunOutputs({
      run: set.run,
      input: set.input,
      expectedManifestChecksum: null,
      reader: mapReader(set.files),
      allowFakeEngine: true,
    });
    expect(none).toMatchObject({ ok: false, check: 'MANIFEST_CHECKSUM' });
    const flipped = mutate(set.files, set.manifestKey, (b) =>
      Uint8Array.from(b, (x, i) => (i === 3 ? x ^ 1 : x)),
    );
    expect(await verify(set, flipped)).toMatchObject({ ok: false, check: 'MANIFEST_CHECKSUM' });
  });

  it('MANIFEST_CONTRACT when the manifest bytes hash correctly but are not a ResultManifest', async () => {
    const set = buildOutputSet(SPEC);
    const bytes = new TextEncoder().encode('{"schemaVersion":"1.0.0"}');
    const files = mutate(set.files, set.manifestKey, () => bytes);
    const checksum = (await import('@simtj/contracts')).sha256Hex(bytes);
    const result = await verifyRunOutputs({
      run: set.run,
      input: set.input,
      expectedManifestChecksum: `sha256:${checksum}`,
      reader: mapReader(files),
      allowFakeEngine: true,
    });
    expect(result).toMatchObject({ ok: false, check: 'MANIFEST_CONTRACT' });
  });

  it('ARTIFACT_MISSING and ARTIFACT_CHECKSUM for a listed object', async () => {
    const set = buildOutputSet(SPEC);
    const target = set.manifest.artifactChecksums.find((e) => e.s3Key.endsWith('stats.xml'))
      ?.s3Key as string;
    const missing = new Map(set.files);
    missing.delete(target);
    expect(await verify(set, missing)).toMatchObject({ ok: false, check: 'ARTIFACT_MISSING' });
    const changed = mutate(set.files, target, (b) => Uint8Array.from([...b, 1]));
    expect(await verify(set, changed)).toMatchObject({ ok: false, check: 'ARTIFACT_CHECKSUM' });
  });

  describe('edge metrics (X-02)', () => {
    const WITH_EDGES: OutputSetSpec = { ...SPEC, edgeMetrics: true, trajectoryChunks: true };
    const edgeKey = (set: OutputSet): string => set.manifest.edgeMetricsKey as string;
    const enc = new TextEncoder();
    /** Replaces edge-metrics.json and re-seals manifest.json (checksum entry and pointer), so
     * the only thing left to reject is the document itself. */
    const verifyWithEdgeDocument = (set: OutputSet, document: unknown): Promise<VerifyResult> => {
      const body = enc.encode(JSON.stringify(document));
      const manifest = JSON.parse(new TextDecoder().decode(set.files.get(set.manifestKey))) as {
        artifactChecksums: { s3Key: string; checksum: string }[];
      };
      const entry = manifest.artifactChecksums.find((e) => e.s3Key === edgeKey(set));
      (entry as { checksum: string }).checksum = `sha256:${sha256Hex(body)}`;
      const sealed = enc.encode(JSON.stringify(manifest));
      const files = new Map(set.files);
      files.set(edgeKey(set), body);
      files.set(set.manifestKey, sealed);
      return verifyRunOutputs({
        run: set.run,
        input: set.input,
        expectedManifestChecksum: `sha256:${sha256Hex(sealed)}`,
        reader: mapReader(files),
        allowFakeEngine: true,
      });
    };
    it('accepts a manifest with trajectoryChunks and a valid edge-metrics.json', async () => {
      const set = buildOutputSet(WITH_EDGES);
      expect(set.manifest.edgeMetricsKey).toBeDefined();
      expect(set.manifest.trajectoryChunks).toHaveLength(3);
      expect(await verify(set, set.files)).toMatchObject({ ok: true });
    });
    it('a manifest without edgeMetricsKey or trajectoryChunks still verifies (older runs)', async () => {
      const set = buildOutputSet(SPEC);
      expect(set.manifest.edgeMetricsKey).toBeUndefined();
      expect(await verify(set, set.files)).toMatchObject({ ok: true });
    });
    it('EDGE_METRICS_CONTRACT when the file is not an EdgeMetrics', async () => {
      const set = buildOutputSet(WITH_EDGES);
      expect(
        await verifyWithEdgeDocument(set, { schemaVersion: '1.0.0', items: [] }),
      ).toMatchObject({
        ok: false,
        check: 'EDGE_METRICS_CONTRACT',
      });
      const duplicate = {
        schemaVersion: '1.0.0',
        networkRevisionId: set.run.networkRevisionId,
        items: [1, 2].map(() => ({
          edgeId: 'edge-1',
          meanSpeedMps: 1,
          meanWaitingTimeSeconds: 0,
          occupancyPercent: 0,
        })),
      };
      expect(await verifyWithEdgeDocument(set, duplicate)).toMatchObject({
        ok: false,
        check: 'EDGE_METRICS_CONTRACT',
      });
    });
    it('EDGE_METRICS_CONTRACT when the file describes another network revision', async () => {
      const set = buildOutputSet(WITH_EDGES);
      const other = {
        schemaVersion: '1.0.0',
        networkRevisionId: 'net-other',
        items: [],
      };
      expect(await verifyWithEdgeDocument(set, other)).toMatchObject({
        ok: false,
        check: 'EDGE_METRICS_CONTRACT',
      });
    });
    it('ARTIFACT_CHECKSUM when the edge metrics bytes differ from their checksum', async () => {
      const set = buildOutputSet(WITH_EDGES);
      const changed = mutate(set.files, edgeKey(set), (b) => Uint8Array.from([...b, 32]));
      expect(await verify(set, changed)).toMatchObject({ ok: false, check: 'ARTIFACT_CHECKSUM' });
    });
    it('ARTIFACT_MISSING when edge-metrics.json is absent', async () => {
      const set = buildOutputSet(WITH_EDGES);
      const files = new Map(set.files);
      files.delete(edgeKey(set));
      expect(await verify(set, files)).toMatchObject({ ok: false, check: 'ARTIFACT_MISSING' });
    });
  });
  it('FAKE_ENGINE unless the harness allows it (16.4)', async () => {
    const set = buildOutputSet(SPEC);
    expect(await verify(set, set.files, false)).toMatchObject({ ok: false, check: 'FAKE_ENGINE' });
  });

  it('FIELD_MISMATCH when the manifest describes another network revision', async () => {
    const set = buildOutputSet(SPEC);
    const other: Run = { ...set.run, networkRevisionId: 'net-other' };
    const result = await verifyRunOutputs({
      run: other,
      input: set.input,
      expectedManifestChecksum: set.manifestChecksum,
      reader: mapReader(set.files),
      allowFakeEngine: true,
    });
    expect(result).toMatchObject({ ok: false, check: 'FIELD_MISMATCH' });
  });

  it('FINGERPRINT when the input manifest differs from the one the runner used', async () => {
    const set = buildOutputSet(SPEC);
    const input = { ...set.input, interventionsChecksum: `sha256:${'e'.repeat(64)}` as const };
    const result = await verifyRunOutputs({
      run: set.run,
      input,
      expectedManifestChecksum: set.manifestChecksum,
      reader: mapReader(set.files),
      allowFakeEngine: true,
    });
    expect(result).toMatchObject({ ok: false, check: 'FINGERPRINT' });
  });
});

/** One corruption of one object, as Requirement 5.10 states them. */
const corruptionArb = fc.record({
  object: fc.nat(1000),
  kind: fc.constantFrom('flip', 'delete', 'rename'),
  offset: fc.nat(100_000),
});

describe('Feature: simulation-lifecycle', () => {
  it('property 4: A corrupted output set is never accepted (Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 5.10, 6.12)', async () => {
    await fc.assert(
      fc.asyncProperty(outputSetSpecArb, corruptionArb, async (spec, corruption) => {
        const set = buildOutputSet(spec);
        // The valid set is accepted, so a rejection below is caused by the corruption.
        expect((await verify(set, set.files)).ok).toBe(true);

        const key = set.keys[corruption.object % set.keys.length] as string;
        const files = new Map(set.files);
        if (corruption.kind === 'delete') {
          files.delete(key);
        } else if (corruption.kind === 'rename') {
          files.set(`${key}.renamed`, files.get(key) as Uint8Array);
          files.delete(key);
        } else {
          const body = files.get(key) as Uint8Array;
          // A byte of an empty object cannot be flipped; appending one is the corruption.
          files.set(
            key,
            body.length === 0
              ? Uint8Array.from([1])
              : Uint8Array.from(body, (b, i) =>
                  i === corruption.offset % body.length ? b ^ 0xff : b,
                ),
          );
        }
        const result = await verify(set, files);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          const isManifest = key === set.manifestKey;
          if (corruption.kind === 'flip') {
            expect(result.check).toBe(isManifest ? 'MANIFEST_CHECKSUM' : 'ARTIFACT_CHECKSUM');
          } else {
            expect(result.check).toBe(isManifest ? 'MANIFEST_MISSING' : 'ARTIFACT_MISSING');
          }
        }

        // The Run_Finalizer turns the rejection into FAILED / MANIFEST_INVALID and never
        // sets the result pointer (5.8, 5.10, 6.12).
        const w = makeLifeWorld();
        const run: Run = {
          ...set.run,
          status: 'RUNNING',
          resultManifestChecksum: set.manifestChecksum,
        };
        await seedRun(w, run);
        for (const [objectKey, body] of files) w.objects.seed(objectKey, body);
        w.objects.seed(
          runInputKey({ projectId: run.projectId, runId: run.runId, name: 'run-input.json' }),
          JSON.stringify(set.input),
        );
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
          stateInputFor(run, { task: taskStop() }),
          true,
        );
        const item = await w.db.getItem(runKey(run.runId));
        const stored = runFromItem(item as never);
        expect(stored.status).toBe('FAILED');
        expect(stored.failure?.category).toBe('MANIFEST_INVALID');
        expect(stored.resultManifestS3Key).toBeUndefined();
      }),
    );
  });
});
