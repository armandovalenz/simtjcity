// Real Web Worker, DecompressionStream and crypto.subtle for the scene (task 9.8, Requirements 4.4,
// 8.2 to 8.4): the geometry worker parses the NetworkGeometry off the main thread, and the signal
// bytes steps verify a checksum and decode a real gzip chunk.
import { describe, expect, it } from 'vitest';
import { parseContract } from '@simtj/contracts';
import fixture from '../../../../../../packages/contracts/fixtures/valid/network-geometry/1.0.0/signalized-junction.json';
import { sha256Checksum } from '../chunks/checksum';
import { decodeSignalBytes } from '../chunks/decode-chunk-bytes';
import { createGeometryWorkerPort } from './geometry-worker-port';

const RUN_ID = 'run-zonario01';
const NET = 'net-zonario01';

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

const chunkJson = JSON.stringify({
  schemaVersion: '1.0.0',
  runId: RUN_ID,
  networkRevisionId: NET,
  chunkIndex: 1,
  startSeconds: 0,
  endSeconds: 300,
  signals: [{ tlsId: 'j1', linkCount: 2, initial: 'rG', changes: [{ t: 10, state: 'Gr' }] }],
});

describe('geometry worker in a real browser', () => {
  it('parses the NetworkGeometry in a Web Worker and returns the collections (4.4)', async () => {
    const port = createGeometryWorkerPort();
    try {
      const text = JSON.stringify(fixture);
      const bytes = new TextEncoder().encode(text).buffer;
      const started = performance.now();
      const answer = await port.process({ bytes, networkRevisionId: fixture.networkRevisionId });
      expect(answer.ok).toBe(true);
      if (!answer.ok) return;
      expect(answer.counts.lanes).toBe(fixture.lanes.length);
      expect(answer.knownTlsIds).toContain('j1');
      expect(answer.headRefs.length).toBeGreaterThan(0);
      expect(parseContract('NetworkGeometry', fixture).ok).toBe(true);
      expect(JSON.parse(answer.surfaces)).toMatchObject({ type: 'FeatureCollection' });
      expect(performance.now() - started).toBeLessThan(10_000);
    } finally {
      port.terminate();
    }
  });

  it('answers invalid for a document of another revision', async () => {
    const port = createGeometryWorkerPort();
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(fixture)).buffer;
      const answer = await port.process({ bytes, networkRevisionId: 'net-other00001' });
      expect(answer).toMatchObject({ ok: false, reason: 'REVISION_MISMATCH' });
    } finally {
      port.terminate();
    }
  });
});

describe('signal chunk decode in a real browser', () => {
  const request = async (text: string, checksumOf?: string) => {
    const bytes = await gzip(text);
    return {
      id: 1,
      kind: 'signal' as const,
      bytes,
      expectedChecksum: checksumOf ?? (await sha256Checksum(bytes)),
      runId: RUN_ID,
      networkRevisionId: NET,
      knownTlsIds: ['j1'],
    };
  };

  it('verifies the checksum, gunzips and decodes a signal chunk (8.2)', async () => {
    const answer = await decodeSignalBytes(await request(chunkJson), () => performance.now());
    expect(answer.ok).toBe(true);
    if (answer.ok) expect(answer.chunk.signals.get('j1')?.initial).toBe('rG');
  });

  it('a wrong checksum is PLAYBACK_SIGNAL_CHECKSUM_MISMATCH (8.3)', async () => {
    const wrong = `sha256:${'0'.repeat(64)}`;
    const answer = await decodeSignalBytes(await request(chunkJson, wrong), () => 0);
    expect(answer).toMatchObject({ ok: false, category: 'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH' });
  });

  it('a tlsId outside the NetworkGeometry is PLAYBACK_SIGNAL_CHUNK_INVALID (8.4)', async () => {
    const req = { ...(await request(chunkJson)), knownTlsIds: ['other'] };
    expect(await decodeSignalBytes(req, () => 0)).toMatchObject({
      ok: false,
      category: 'PLAYBACK_SIGNAL_CHUNK_INVALID',
    });
  });

  it('an already decompressed body fails the magic check', async () => {
    const bytes = new TextEncoder().encode(chunkJson).buffer;
    const answer = await decodeSignalBytes(
      {
        id: 1,
        kind: 'signal',
        bytes,
        expectedChecksum: await sha256Checksum(bytes),
        runId: RUN_ID,
        networkRevisionId: NET,
        knownTlsIds: ['j1'],
      },
      () => 0,
    );
    expect(answer).toMatchObject({ ok: false, category: 'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH' });
  });
});
