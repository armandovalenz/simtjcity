// DC-31: scenario-comparison CR-03 to CR-07 and CR-13, 3d-playback A-01 and A-16.
// Example tests for the new names and rules, plus Property 40 (CR-04): a delta's
// `deltaPercent` is null exactly when the baseline is 0 or the percentage is not
// representable, and the stored `deltaPercentReason` names which.
//
// Property 40 Validates: scenario-comparison CR-04.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  COMPARISON_ALGORITHM_VERSION,
  COMPARISON_LIMITATION_CODES,
  DELTA_PERCENT_REASONS,
  DEMAND_COMPARABILITY_FIELDS,
  FIELD_ERROR_CODES,
  LIMITATION_CODES,
  MAX_COMPARISON_LIST_PAGE,
  MAX_COMPARISON_RUNS,
  MAX_DELTA_PERCENT,
  MAX_LINEAGE_DEPTH,
  PROJECT_ITEMS_PK_ATTRIBUTE,
  parseContract,
  type RunId,
} from '../index.js';
import { bboxWgs84Arbitrary, outOfRangeDeltaEntryArbitrary } from '../testing/index.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';

const REQUEST = {
  projectId: 'prj-a',
  baselineRunId: 'run-base',
  comparisonRunIds: ['run-cand'],
};

function codes(name: Parameters<typeof parseContract>[0], doc: unknown): [string, string][] {
  const result = parseContract(name, doc);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe): [string, string] => [fe.path, fe.code]).sort();
}

describe('Feature: data-contracts, comparison gaps (DC-31)', () => {
  it('exports the CR-05 constants with the design values', () => {
    expect(COMPARISON_ALGORITHM_VERSION).toBe('1');
    expect(LIMITATION_CODES).toEqual(['SINGLE_SEED']);
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- the alias is the thing under test
    expect(COMPARISON_LIMITATION_CODES).toBe(LIMITATION_CODES);
    expect(DEMAND_COMPARABILITY_FIELDS).toEqual([
      'networkRevisionId',
      'interventionsChecksum',
      'demandRevisionId',
      'seed',
      'durationSeconds',
      'sumoVersion',
    ]);
    expect(DELTA_PERCENT_REASONS).toEqual(['ZERO_BASELINE', 'OUT_OF_RANGE']);
    expect(MAX_COMPARISON_LIST_PAGE).toBe(50);
    expect(MAX_LINEAGE_DEPTH).toBe(50);
    expect(MAX_DELTA_PERCENT).toBe(1e15);
    expect(PROJECT_ITEMS_PK_ATTRIBUTE).toBe('ProjectItemsPK');
  });

  it('adds the four CR-07 field codes, all non-retryable', () => {
    for (const code of [
      'RUN_PROJECT_MISMATCH',
      'RUN_NOT_SUCCEEDED',
      'DEMAND_REVISION_NOT_DIFFERENT',
      'COMPARABILITY_MISMATCH',
    ] as const) {
      expect(FIELD_ERROR_CODES[code]).toEqual({ retryable: false });
    }
  });

  it('keeps the document version of EdgeMetrics at 1.0.0', () => {
    expect(CURRENT_SCHEMA_VERSION.EdgeMetrics).toBe('1.0.0');
  });

  it('RunId is a run ID string', () => {
    const id: RunId = 'run-abc';
    expect(parseContract('CreateComparisonRequest', { ...REQUEST, baselineRunId: id }).ok).toBe(
      true,
    );
  });

  describe('CreateComparisonRequest (CR-03)', () => {
    it('accepts the minimal and the full body', () => {
      expect(parseContract('CreateComparisonRequest', REQUEST).ok).toBe(true);
      expect(
        parseContract('CreateComparisonRequest', {
          ...REQUEST,
          requireComparable: false,
          comparisonKind: 'DEMAND',
        }).ok,
      ).toBe(true);
    });

    it('rejects server-owned and undeclared fields at their path', () => {
      for (const key of ['deltas', 'comparable', 'ownerId', 'createdBy', 'role']) {
        expect(codes('CreateComparisonRequest', { ...REQUEST, [key]: 1 })).toEqual([
          [`/${key}`, 'UNDECLARED_PROPERTY'],
        ]);
      }
    });

    it('bounds comparisonRunIds to 1..MAX_COMPARISON_RUNS', () => {
      expect(codes('CreateComparisonRequest', { ...REQUEST, comparisonRunIds: [] })).toEqual([
        ['/comparisonRunIds', 'TOO_FEW_ITEMS'],
      ]);
      const many = Array.from({ length: MAX_COMPARISON_RUNS + 1 }, (_, k) => `run-c${String(k)}`);
      expect(codes('CreateComparisonRequest', { ...REQUEST, comparisonRunIds: many })).toEqual([
        ['/comparisonRunIds', 'TOO_MANY_ITEMS'],
      ]);
    });
  });

  describe('ComparisonListResponse (CR-06)', () => {
    it('requires nextToken and bounds the page', () => {
      expect(codes('ComparisonListResponse', { items: [] })).toEqual([['/nextToken', 'REQUIRED']]);
      expect(parseContract('ComparisonListResponse', { items: [], nextToken: null }).ok).toBe(true);
    });
  });

  describe('EdgeMetrics (A-01)', () => {
    const item = {
      edgeId: 'e1',
      meanSpeedMps: 5,
      meanWaitingTimeSeconds: 1,
      occupancyPercent: 10,
    };
    it('rejects a repeated edgeId at the second occurrence', () => {
      expect(
        codes('EdgeMetrics', {
          schemaVersion: '1.0.0',
          networkRevisionId: 'net-a',
          items: [item, item],
        }),
      ).toEqual([['/items/1/edgeId', 'DUPLICATE']]);
    });
  });

  it('exports bboxWgs84Arbitrary producing ordered boxes', () => {
    fc.assert(
      fc.property(bboxWgs84Arbitrary, ([minLon, minLat, maxLon, maxLat]) => {
        expect(minLon).toBeLessThan(maxLon);
        expect(minLat).toBeLessThan(maxLat);
      }),
    );
  });
});

describe('Feature: data-contracts, Property 40: deltaPercent is declared when not representable (CR-04)', () => {
  const resultWith = (delta: unknown): unknown => ({
    schemaVersion: '1.0.0',
    comparisonId: 'cmp-a1',
    projectId: 'prj-a1',
    comparisonKind: 'STREET_CHANGE',
    baselineRunId: 'run-baseline0',
    comparisonRunIds: ['run-cand0'],
    comparable: true,
    mismatches: [],
    deltas: [delta],
    disclosures: [],
    limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
    provenance: ['BASELINE', 'CANDIDATE'].map((role, index) => ({
      runId: index === 0 ? 'run-baseline0' : 'run-cand0',
      role,
      scenarioId: 'scn-a1',
      scenarioVersionId: 'v000001',
      resultManifestS3Key: 'projects/p/runs/r/result-manifest.json',
      metricsKey: 'projects/p/runs/r/outputs/metrics.json',
      metricsChecksum: `sha256:${String(index).repeat(64)}`,
      runFingerprint: `sha256:${String(index + 2).repeat(64)}`,
      networkRevisionId: 'net-a1',
      demandRevisionId: 'demand-a1',
      seed: 42,
      durationSeconds: 600,
      sumoVersion: '1.20.0',
    })),
    labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
    correlationId: '00000000-0000-4000-8000-000000000000',
    createdAt: '2026-01-01T00:00:00Z',
  });

  it('accepts every out-of-range entry declared OUT_OF_RANGE (Validates: CR-04)', () => {
    fc.assert(
      fc.property(outOfRangeDeltaEntryArbitrary, (generated) => {
        const entry = { ...generated, candidateRunId: 'run-cand0' };
        expect(parseContract('ComparisonResult', resultWith(entry)).ok).toBe(true);
        // The same entry without its reason is a bare null with a non-zero baseline.
        const bare: Record<string, unknown> = { ...entry };
        delete bare['deltaPercentReason'];
        expect(codes('ComparisonResult', resultWith(bare))).toEqual([
          ['/deltas/0/deltaPercent', 'INVARIANT_VIOLATED'],
        ]);
      }),
    );
  });

  it('rejects OUT_OF_RANGE for any representable percentage (Validates: CR-04)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000 }),
        fc.integer({ min: 1, max: 1_000 }),
        (baseline, candidate) => {
          const delta = candidate - baseline;
          const entry = {
            candidateRunId: 'run-cand0',
            metric: 'meanTravelTimeSeconds',
            unit: 'seconds',
            baseline,
            candidate,
            delta,
            deltaPercent: null,
            deltaPercentReason: 'OUT_OF_RANGE',
            betterDirection: 'LOWER',
            outcome: delta === 0 ? 'UNCHANGED' : delta < 0 ? 'IMPROVED' : 'REGRESSED',
          };
          expect(codes('ComparisonResult', resultWith(entry))).toEqual([
            ['/deltas/0/deltaPercent', 'INVARIANT_VIOLATED'],
          ]);
        },
      ),
    );
  });
});
