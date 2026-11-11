// 3d-playback X-01 and X-02 (DC-32) on `ResultManifest`: `trajectoryChunks` holds one
// time range per trajectory key, ordered, non-overlapping and within `durationSeconds`;
// a present `edgeMetricsKey` on a SUCCEEDED manifest needs an `artifactChecksums` entry.
// The property: for any valid manifest with contiguous chunk windows, the manifest
// parses, and one injected defect fails at exactly the defect's path and field code.
//
// Validates: 3d-playback X-01, X-02 (DC-32); data-contracts Requirement 10.8
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { parseContract } from '../validate.js';

interface ChunkRange {
  chunkIndex: number;
  startSimTimeSeconds: number;
  endSimTimeSeconds: number;
}
type Manifest = Record<string, unknown> & {
  durationSeconds: number;
  trajectoryKeys: string[];
  trajectoryChunks: ChunkRange[];
  artifactChecksums: { s3Key: string; checksum: string }[];
};

const SEED = JSON.parse(
  readFileSync(
    join(CONTRACT_FIXTURES_DIR, 'valid/result-manifest/1.0.0/succeeded-chunks-edge-metrics.json'),
    'utf8',
  ),
) as Manifest;
const PREFIX = 'projects/prj-tijuana/runs/run-zonario01/outputs';
const CHECKSUM = `sha256:${'3'.repeat(64)}`;

/** A valid SUCCEEDED manifest with `n` chunks whose windows tile part of [0, duration]. */
const manifestArbitrary: fc.Arbitrary<Manifest> = fc
  .tuple(fc.integer({ min: 60, max: 7_200 }), fc.integer({ min: 1, max: 8 }))
  .chain(([duration, n]) =>
    fc
      .uniqueArray(fc.integer({ min: 0, max: duration }), { minLength: n + 1, maxLength: n + 1 })
      .map((cuts) => {
        const bounds = [...cuts].sort((a, b) => a - b);
        const keys = Array.from({ length: n }, (_v, i) => {
          return `${PREFIX}/trajectories-${String(i + 1).padStart(4, '0')}.json.gz`;
        });
        const chunks = keys.map((_k, i) => ({
          chunkIndex: i + 1,
          startSimTimeSeconds: bounds[i] ?? 0,
          endSimTimeSeconds: bounds[i + 1] ?? 0,
        }));
        const metricsKey = `${PREFIX}/metrics.json`;
        const edgeMetricsKey = `${PREFIX}/edge-metrics.json`;
        return {
          ...SEED,
          durationSeconds: duration,
          metricsKey,
          edgeMetricsKey,
          trajectoryKeys: keys,
          trajectoryChunks: chunks,
          artifactChecksums: [metricsKey, ...keys, edgeMetricsKey].map((s3Key) => ({
            s3Key,
            checksum: CHECKSUM,
          })),
        };
      }),
  );

type Defect = (m: Manifest) => { doc: Manifest; path: string; code: string } | null;

const DEFECTS: Record<string, Defect> = {
  missingRange: (m) => ({
    doc: { ...m, trajectoryChunks: m.trajectoryChunks.slice(0, -1) },
    path: '/trajectoryChunks',
    code: 'INVARIANT_VIOLATED',
  }),
  wrongIndex: (m) => {
    const k = m.trajectoryChunks.length - 1;
    const chunks = m.trajectoryChunks.map((c, i) => (i === k ? { ...c, chunkIndex: k + 2 } : c));
    return {
      doc: { ...m, trajectoryChunks: chunks },
      path: `/trajectoryChunks/${String(k)}/chunkIndex`,
      code: 'INVARIANT_VIOLATED',
    };
  },
  emptyWindow: (m) => {
    const chunks = m.trajectoryChunks.map((c, i) =>
      i === 0 ? { ...c, endSimTimeSeconds: c.startSimTimeSeconds } : c,
    );
    return {
      doc: { ...m, trajectoryChunks: chunks },
      path: '/trajectoryChunks/0/endSimTimeSeconds',
      code: 'INVARIANT_VIOLATED',
    };
  },
  beyondDuration: (m) => {
    const k = m.trajectoryChunks.length - 1;
    const chunks = m.trajectoryChunks.map((c, i) =>
      i === k ? { ...c, endSimTimeSeconds: m.durationSeconds + 1 } : c,
    );
    return {
      doc: { ...m, trajectoryChunks: chunks },
      path: `/trajectoryChunks/${String(k)}/endSimTimeSeconds`,
      code: 'OUT_OF_RANGE',
    };
  },
  overlap: (m) => {
    if (m.trajectoryChunks.length < 2) return null;
    const chunks = m.trajectoryChunks.map((c, i, all) =>
      i === 1 ? { ...c, startSimTimeSeconds: all[0]?.startSimTimeSeconds ?? 0 } : c,
    );
    return {
      doc: { ...m, trajectoryChunks: chunks },
      path: '/trajectoryChunks/1/startSimTimeSeconds',
      code: 'INVARIANT_VIOLATED',
    };
  },
  edgeMetricsUnchecksummed: (m) => ({
    doc: { ...m, artifactChecksums: m.artifactChecksums.slice(0, -1) },
    path: '/artifactChecksums',
    code: 'INVARIANT_VIOLATED',
  }),
};

describe('ResultManifest trajectoryChunks and edgeMetricsKey (DC-32)', () => {
  it('Property X-01: valid chunk ranges parse; one defect fails at its path (Validates: 3d-playback X-01, X-02)', () => {
    fc.assert(
      fc.property(manifestArbitrary, fc.constantFrom(...Object.keys(DEFECTS)), (m, name) => {
        expect(parseContract('ResultManifest', m).ok).toBe(true);
        const injected = DEFECTS[name]?.(m);
        if (injected === null || injected === undefined) return;
        const result = parseContract('ResultManifest', injected.doc);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.issues.fieldErrors.map((e) => [e.path, e.code])).toEqual([
          [injected.path, injected.code],
        ]);
      }),
    );
  });

  it('accepts a manifest without the new fields (backward compatible)', () => {
    const legacy: Record<string, unknown> = { ...SEED };
    delete legacy['trajectoryChunks'];
    delete legacy['edgeMetricsKey'];
    legacy['artifactChecksums'] = SEED.artifactChecksums.filter(
      (e) => e.s3Key !== SEED['edgeMetricsKey'],
    );
    expect(parseContract('ResultManifest', legacy).ok).toBe(true);
  });

  it('accepts touching windows and an end equal to durationSeconds', () => {
    expect(parseContract('ResultManifest', SEED).ok).toBe(true);
  });
});
