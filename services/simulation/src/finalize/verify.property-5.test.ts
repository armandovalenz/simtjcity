// Feature: 3d-sumo-scene, Property 5: A manifest with signal keys is accepted if and only if
// checksums and ranges are consistent
//
// For any generated result manifest with `signalStateKeys`, `signalStateChunks` and
// `artifactChecksums` (with keys randomly missing, duplicated or mismatched, and ranges randomly
// unordered, overlapping or beyond `durationSeconds`), the manifest validator accepts the
// manifest if and only if every key has a matching checksum entry and the ranges are ordered,
// non-overlapping and within `durationSeconds`.
//
// Validates: Requirements 5.4, 7.7
import fc from 'fast-check';
import { describe, it } from 'vitest';
import { expect } from 'vitest';
import {
  buildOutputSet,
  mapReader,
  type SignalChecksumMode,
} from '../../test/support/output-set.js';
import { verifyRunOutputs } from './verify.js';

const DURATION = 600;

const windowArb = fc
  .integer({ min: 0, max: DURATION + 100 })
  .chain((start) =>
    fc.integer({ min: start + 1, max: start + 400 }).map((end) => ({ start, end })),
  );

const caseArb = fc.record({
  windows: fc.array(windowArb, { minLength: 1, maxLength: 4 }),
  modes: fc.array(fc.constantFrom<SignalChecksumMode>('ok', 'ok', 'ok', 'missing', 'wrong'), {
    minLength: 4,
    maxLength: 4,
  }),
  duplicateKey: fc.boolean(),
  ordered: fc.boolean(),
});

describe('Feature: 3d-sumo-scene', () => {
  it('property 5: a manifest with signal keys is accepted if and only if checksums and ranges are consistent (Validates: Requirements 5.4, 7.7)', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ windows, modes, duplicateKey, ordered }) => {
        // `ordered` lays the windows end to end (consistent ranges); otherwise they are as drawn,
        // which may be unordered, overlapping or past `durationSeconds`.
        const laid = ordered
          ? windows.reduce<{ start: number; end: number }[]>((acc, w) => {
              const start = acc.at(-1)?.end ?? 0;
              acc.push({ start, end: start + (w.end - w.start) });
              return acc;
            }, [])
          : windows;
        const checksums = modes.slice(0, laid.length);
        const set = buildOutputSet({
          seed: 1,
          durationSeconds: DURATION,
          chunkCount: 1,
          extras: [],
          metricValues: [1],
          configSeed: 3,
          interventionsSeed: 4,
          unroutable: false,
          signals: {
            windows: laid,
            tlsIds: ['tls-a'],
            checksums,
            duplicateKey,
            allowInvalid: true,
          },
        });
        const rangesOk = laid.every(
          (w, i) =>
            w.end <= DURATION && (i === 0 || (laid[i - 1] as { end: number }).end <= w.start),
        );
        const checksumsOk = checksums.every((m) => m === 'ok');
        const keysOk = !(duplicateKey && laid.length >= 2);
        const result = await verifyRunOutputs({
          run: set.run,
          input: set.input,
          expectedManifestChecksum: set.manifestChecksum,
          reader: mapReader(set.files),
          allowFakeEngine: true,
        });
        expect(result.ok).toBe(rangesOk && checksumsOk && keysOk);
      }),
    );
  });
});
