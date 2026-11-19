// Signal artifacts in the manifest validator (3d-sumo-scene Requirement 7.2, 7.3). The output
// sets are LABELLED FAKE (`test/support/output-set.ts`); nothing here came from a SUMO run.
import { gunzipSync, gzipSync } from 'node:zlib';
import { sha256Hex, signalStateChunkKey } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildOutputSet,
  mapReader,
  type OutputSet,
  type OutputSetSpec,
  type SignalSpec,
} from '../../test/support/output-set.js';
import { verifyRunOutputs, type VerifyResult } from './verify.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

const BASE: OutputSetSpec = {
  seed: 7,
  durationSeconds: 600,
  chunkCount: 2,
  extras: [],
  metricValues: [1, 2, 3, 4, 5],
  configSeed: 9,
  interventionsSeed: 2,
  unroutable: false,
};
const SIGNALS: SignalSpec = {
  windows: [
    { start: 0, end: 300 },
    { start: 300, end: 600 },
  ],
  tlsIds: ['tls-a', 'tls-b'],
  geometryTlsIds: ['tls-a', 'tls-b', 'tls-c'],
  junctionCount: 2,
};
const withSignals = (signals: Partial<SignalSpec> = {}): OutputSet =>
  buildOutputSet({ ...BASE, signals: { ...SIGNALS, ...signals } });

const verify = (set: OutputSet, files: ReadonlyMap<string, Uint8Array>): Promise<VerifyResult> =>
  verifyRunOutputs({
    run: set.run,
    input: set.input,
    expectedManifestChecksum: set.manifestChecksum,
    reader: mapReader(files),
    allowFakeEngine: true,
  });

/** Replaces one object and re-seals manifest.json (its checksum entry and its own checksum), so
 * the object's content is the only thing left to reject. */
function verifyWithObject(set: OutputSet, key: string, body: Uint8Array): Promise<VerifyResult> {
  const manifest = JSON.parse(dec.decode(set.files.get(set.manifestKey))) as {
    artifactChecksums: { s3Key: string; checksum: string }[];
  };
  const entry = manifest.artifactChecksums.find((e) => e.s3Key === key);
  (entry as { checksum: string }).checksum = `sha256:${sha256Hex(body)}`;
  const sealed = enc.encode(JSON.stringify(manifest));
  const files = new Map(set.files);
  files.set(key, body);
  files.set(set.manifestKey, sealed);
  return verifyRunOutputs({
    run: set.run,
    input: set.input,
    expectedManifestChecksum: `sha256:${sha256Hex(sealed)}`,
    reader: mapReader(files),
    allowFakeEngine: true,
  });
}

const firstKey = (set: OutputSet): string =>
  signalStateChunkKey({ projectId: set.run.projectId, runId: set.run.runId, chunkIndex: 1 });

function chunkWith(set: OutputSet, change: (chunk: Record<string, unknown>) => void): Uint8Array {
  const gz = set.files.get(firstKey(set)) as Uint8Array;
  const chunk = JSON.parse(dec.decode(gunzip(gz))) as Record<string, unknown>;
  change(chunk);
  return gzipSync(enc.encode(JSON.stringify(chunk)), { level: 6 });
}

const gunzip = (gz: Uint8Array): Uint8Array => gunzipSync(gz);

describe('verifyRunOutputs with signal chunks', () => {
  it('accepts a manifest whose signal chunks match its checksums, windows and network (happy path)', async () => {
    const set = withSignals();
    expect(set.manifest.signalStateKeys).toHaveLength(2);
    expect(await verify(set, set.files)).toMatchObject({ ok: true });
  });

  it('accepts signalStateKeys: [] (exported, no signalized junction)', async () => {
    const set = withSignals({ windows: [], tlsIds: [], junctionCount: 0 });
    expect(set.manifest.signalStateKeys).toEqual([]);
    expect(await verify(set, set.files)).toMatchObject({ ok: true });
  });

  it('accepts a manifest without signal fields (an older run)', async () => {
    const set = buildOutputSet(BASE);
    expect(set.manifest.signalStateKeys).toBeUndefined();
    expect(await verify(set, set.files)).toMatchObject({ ok: true });
  });

  it('MANIFEST_CONTRACT when a signal key has no checksum entry', async () => {
    const set = withSignals({ checksums: ['ok', 'missing'], allowInvalid: true });
    expect(await verify(set, set.files)).toMatchObject({ ok: false, check: 'MANIFEST_CONTRACT' });
  });

  it('ARTIFACT_CHECKSUM when a signal object differs from its checksum entry', async () => {
    const set = withSignals({ checksums: ['wrong', 'ok'] });
    expect(await verify(set, set.files)).toMatchObject({ ok: false, check: 'ARTIFACT_CHECKSUM' });
  });

  it('ARTIFACT_MISSING when a listed signal object is absent from the bucket', async () => {
    const set = withSignals();
    const files = new Map(set.files);
    files.delete(firstKey(set));
    expect(await verify(set, files)).toMatchObject({ ok: false, check: 'ARTIFACT_MISSING' });
  });

  it('MANIFEST_CONTRACT when the windows overlap or pass durationSeconds', async () => {
    const overlap = withSignals({
      windows: [
        { start: 0, end: 400 },
        { start: 300, end: 600 },
      ],
      allowInvalid: true,
    });
    expect(await verify(overlap, overlap.files)).toMatchObject({
      ok: false,
      check: 'MANIFEST_CONTRACT',
    });
    const beyond = withSignals({
      windows: [{ start: 0, end: 601 }],
      allowInvalid: true,
    });
    expect(await verify(beyond, beyond.files)).toMatchObject({
      ok: false,
      check: 'MANIFEST_CONTRACT',
    });
  });

  it('SIGNAL_UNKNOWN_TLS when a chunk names a traffic light the network geometry lacks', async () => {
    const set = withSignals({ geometryTlsIds: ['tls-a'] });
    expect(await verify(set, set.files)).toMatchObject({ ok: false, check: 'SIGNAL_UNKNOWN_TLS' });
  });

  it('skips the geometry cross-check when the geometry is absent, and keeps the count check', async () => {
    const noGeometry = withSignals({ tlsIds: ['tls-a', 'tls-x'] });
    const files = new Map(noGeometry.files);
    for (const key of noGeometry.keys) if (key.endsWith('network-geometry.json')) files.delete(key);
    expect(await verify(noGeometry, files)).toMatchObject({ ok: true });
    const wrongCount = withSignals({ junctionCount: 3 });
    expect(await verify(wrongCount, wrongCount.files)).toMatchObject({
      ok: false,
      check: 'SIGNAL_CONTRACT',
    });
  });

  it('SIGNAL_CONTRACT when a chunk belongs to another run or network revision', async () => {
    const set = withSignals();
    const key = firstKey(set);
    expect(
      await verifyWithObject(
        set,
        key,
        chunkWith(set, (c) => {
          c['runId'] = 'run-someoneelse';
        }),
      ),
    ).toMatchObject({ ok: false, check: 'SIGNAL_CONTRACT' });
    expect(
      await verifyWithObject(
        set,
        key,
        chunkWith(set, (c) => {
          c['networkRevisionId'] = 'net-other';
        }),
      ),
    ).toMatchObject({ ok: false, check: 'SIGNAL_CONTRACT' });
  });

  it('SIGNAL_CONTRACT when a chunk is not a SignalStateChunk or disagrees with its manifest window', async () => {
    const set = withSignals();
    const key = firstKey(set);
    expect(
      await verifyWithObject(set, key, gzipSync(enc.encode('{"schemaVersion":"1.0.0"}'))),
    ).toMatchObject({ ok: false, check: 'SIGNAL_CONTRACT' });
    expect(await verifyWithObject(set, key, enc.encode('not gzip'))).toMatchObject({
      ok: false,
      check: 'SIGNAL_CONTRACT',
    });
    expect(
      await verifyWithObject(
        set,
        key,
        chunkWith(set, (c) => {
          c['endSeconds'] = 299;
        }),
      ),
    ).toMatchObject({ ok: false, check: 'SIGNAL_CONTRACT' });
  });
});
