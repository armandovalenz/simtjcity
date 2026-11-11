// Worker browser test (task 15.4): a real DecompressionStream, crypto.subtle and Web Worker against
// the gzip chunk written by the Python runner's `chunk_frames`. The chunk is the FAKE baseline
// (testing/fixtures/baseline-fake/README.md): real writer bytes, no SUMO simulation behind them.
import { describe, expect, it } from 'vitest';
import manifest from '../testing/fixtures/baseline-fake/manifest.json';
import { commands } from 'vitest/browser';
import { decodeChunkBytes } from './decode-chunk-bytes';
import { createChunkWorkerPort } from './worker-port';

const RUN_ID = manifest.runId;
const KEY = manifest.trajectoryKeys[0];
const EXPECTED = manifest.artifactChecksums.find((c) => c.s3Key === KEY)?.checksum ?? '';

// The dev server would add Content-Encoding: gzip to a .gz URL and the browser would hand us
// decompressed bytes (the A-03 case), so the stored bytes are read through a server command.
async function chunkBytes(): Promise<ArrayBuffer> {
  const base64 = await commands.readFile(
    'src/features/playback/testing/fixtures/baseline-fake/trajectories-0001.json.gz',
    'base64',
  );
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out.buffer;
}

function flip(bytes: ArrayBuffer, index: number): void {
  const view = new Uint8Array(bytes);
  view.set([(view[index] ?? 0) ^ 0xff], index);
}

describe('chunk decode in a real browser', () => {
  it('matches the manifest checksum and decodes (8.4, 8.6)', async () => {
    const bytes = await chunkBytes();
    const answer = await decodeChunkBytes(
      { id: 1, bytes, expectedChecksum: EXPECTED, runId: RUN_ID },
      () => performance.now(),
    );
    expect(answer.ok).toBe(true);
    if (answer.ok) {
      expect(answer.chunk.chunkIndex).toBe(1);
      expect(answer.chunk.tracks.length).toBeGreaterThan(0);
      expect(answer.decodeMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('a flipped byte gives PLAYBACK_CHECKSUM_MISMATCH (8.5)', async () => {
    const bytes = await chunkBytes();
    flip(bytes, bytes.byteLength - 12);
    const answer = await decodeChunkBytes(
      { id: 1, bytes, expectedChecksum: EXPECTED, runId: RUN_ID },
      () => 0,
    );
    expect(answer).toMatchObject({ ok: false, category: 'PLAYBACK_CHECKSUM_MISMATCH' });
  });

  it('an already decompressed body gives PLAYBACK_CHECKSUM_MISMATCH through the magic check', async () => {
    const bytes = await chunkBytes();
    const text = await new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer();
    const answer = await decodeChunkBytes(
      { id: 1, bytes: text, expectedChecksum: EXPECTED, runId: RUN_ID },
      () => 0,
    );
    expect(answer).toMatchObject({ ok: false, category: 'PLAYBACK_CHECKSUM_MISMATCH' });
  });

  it('a wrong runId is PLAYBACK_CHUNK_INVALID', async () => {
    const bytes = await chunkBytes();
    const answer = await decodeChunkBytes(
      { id: 1, bytes, expectedChecksum: EXPECTED, runId: 'run-other' },
      () => 0,
    );
    expect(answer).toMatchObject({ ok: false, category: 'PLAYBACK_CHUNK_INVALID' });
  });

  it('decodes in a real module Web Worker and transfers the buffers', async () => {
    const port = createChunkWorkerPort();
    try {
      const bytes = await chunkBytes();
      const answer = await port.decode({ bytes, expectedChecksum: EXPECTED, runId: RUN_ID });
      expect(bytes.byteLength).toBe(0); // transferred: detached on this side
      expect(answer.ok).toBe(true);
      if (answer.ok) {
        const first = answer.chunk.tracks[0];
        expect(first?.times.length).toBeGreaterThan(0);
        expect(first?.times.buffer.byteLength).toBeGreaterThan(0);
      }
      const flipped = await chunkBytes();
      flip(flipped, 20);
      const bad = await port.decode({ bytes: flipped, expectedChecksum: EXPECTED, runId: RUN_ID });
      expect(bad).toMatchObject({ ok: false, category: 'PLAYBACK_CHECKSUM_MISMATCH' });
    } finally {
      port.terminate();
    }
  });
});
