import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildOutputSet,
  outputSetSpecArb,
  type OutputSet,
  type OutputSetSpec,
} from '../../test/support/output-set.js';
import {
  CHUNK_VERIFY_CONCURRENCY,
  verifyRunOutputs,
  type ObjectReader,
  type VerifyResult,
} from './verify.js';

const SPEC: OutputSetSpec = {
  seed: 3,
  durationSeconds: 600,
  chunkCount: 40,
  extras: [{ name: 'stats.xml', body: 'not json at all <x/>' }],
  metricValues: [1, 2, 3, 4, 5],
  configSeed: 1,
  interventionsSeed: 1,
  unroutable: false,
};

interface Probe {
  readonly reader: ObjectReader;
  readonly stats: { maxOpen: number; open: number; gets: string[]; opens: number };
}

/** A reader that serves 1 KiB pieces and tracks how many streams are open at once. */
function probe(files: ReadonlyMap<string, Uint8Array>): Probe {
  const stats = { maxOpen: 0, open: 0, gets: [] as string[], opens: 0 };
  const reader: ObjectReader = {
    get: (key) => {
      stats.gets.push(key);
      return Promise.resolve(files.get(key) ?? null);
    },
    open: (key) => {
      const body = files.get(key);
      if (body === undefined) return Promise.resolve(null);
      stats.opens += 1;
      stats.open += 1;
      stats.maxOpen = Math.max(stats.maxOpen, stats.open);
      return Promise.resolve(
        (async function* (): AsyncGenerator<Uint8Array> {
          try {
            for (let at = 0; at < body.length; at += 1024) {
              await new Promise((resolve) => setImmediate(resolve));
              yield body.slice(at, at + 1024);
            }
          } finally {
            stats.open -= 1;
          }
        })(),
      );
    },
  };
  return { reader, stats };
}

const run = (set: OutputSet, reader: ObjectReader): Promise<VerifyResult> =>
  verifyRunOutputs({
    run: set.run,
    input: set.input,
    expectedManifestChecksum: set.manifestChecksum,
    reader,
    allowFakeEngine: true,
  });

describe('verifyRunOutputs streaming', () => {
  it('validates many chunks with at most CHUNK_VERIFY_CONCURRENCY streams open', async () => {
    const set = buildOutputSet(SPEC);
    const { reader, stats } = probe(set.files);
    expect(set.manifest.trajectoryKeys).toHaveLength(40);
    expect(await run(set, reader)).toMatchObject({ ok: true });
    expect(stats.maxOpen).toBeLessThanOrEqual(CHUNK_VERIFY_CONCURRENCY);
    expect(stats.maxOpen).toBeGreaterThan(1);
    expect(stats.opens).toBe(set.manifest.artifactChecksums.length);
    expect(stats.open).toBe(0);
  });

  it('reads only the manifest as a whole object; artifacts are streamed', async () => {
    const set = buildOutputSet(SPEC);
    const { reader, stats } = probe(set.files);
    await run(set, reader);
    expect(stats.gets).toEqual([set.manifestKey]);
  });

  it('a flipped byte in a streamed chunk is ARTIFACT_CHECKSUM', async () => {
    const set = buildOutputSet(SPEC);
    const key = set.manifest.trajectoryKeys[17] as string;
    const files = new Map(set.files);
    files.set(
      key,
      Uint8Array.from(files.get(key) as Uint8Array, (b, i) => (i === 5 ? b ^ 1 : b)),
    );
    const { reader, stats } = probe(files);
    expect(await run(set, reader)).toMatchObject({ ok: false, check: 'ARTIFACT_CHECKSUM' });
    expect(stats.open).toBe(0);
  });

  it('a truncated or extended artifact is ARTIFACT_CHECKSUM (byte count is covered)', async () => {
    const set = buildOutputSet(SPEC);
    const key = set.manifest.trajectoryKeys[0] as string;
    const body = set.files.get(key) as Uint8Array;
    for (const changed of [body.slice(0, body.length - 1), Uint8Array.from([...body, 0])]) {
      const files = new Map(set.files).set(key, changed);
      expect(await run(set, probe(files).reader)).toMatchObject({
        ok: false,
        check: 'ARTIFACT_CHECKSUM',
      });
    }
  });

  it('a missing artifact is ARTIFACT_MISSING', async () => {
    const set = buildOutputSet(SPEC);
    const files = new Map(set.files);
    files.delete(set.manifest.trajectoryKeys[39] as string);
    expect(await run(set, probe(files).reader)).toMatchObject({
      ok: false,
      check: 'ARTIFACT_MISSING',
    });
  });

  it('property: concurrency stays bounded and a valid set always verifies', async () => {
    await fc.assert(
      fc.asyncProperty(outputSetSpecArb, fc.integer({ min: 1, max: 12 }), async (spec, chunks) => {
        const set = buildOutputSet({ ...spec, chunkCount: chunks });
        const { reader, stats } = probe(set.files);
        expect((await run(set, reader)).ok).toBe(true);
        expect(stats.maxOpen).toBeLessThanOrEqual(CHUNK_VERIFY_CONCURRENCY);
      }),
      { numRuns: 20 },
    );
  });
});
