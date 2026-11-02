// Unit tests for the comparison and AI constants and the CreatePlanningRequest
// contract (task 11.4; Requirements 5.8, 13.7, 14.7, 14.8, 14.9). Three things:
//
//   1. BETTER_DIRECTION, COMPARISON_KINDS and PLANNING_LOCALES equal their
//      stated values (13.7, 5.8, 14.7).
//   2. CreatePlanningRequest rejects a missing `scenarioId` at `/scenarioId`
//      (14.8) and each server-owned property (`projectId`, `createdBy`, `role`,
//      `status`, `requestId`) as an undeclared property (14.9). The on-disk
//      fixtures under fixtures/invalid/create-planning-request/ exercise the same
//      rejections through both language runners; these assert the TS adapter
//      directly.
//   3. A maximum-size ComparisonResult is built, parsed to prove it is valid,
//      and its canonical byte count printed (R-15). ComparisonResult lives in S3,
//      not DynamoDB, so the 32 KB metadata limit does not apply; the number is
//      recorded, not asserted against a ceiling.

import { describe, expect, it } from 'vitest';
import {
  BETTER_DIRECTION,
  COMPARISON_KINDS,
  PLANNING_LOCALES,
  D02_METRICS,
  METRIC_UNITS,
  type ComparisonResult,
} from '../index.js';
import { canonicalJson } from '../canonical-json.js';
import {
  MAX_COMPARISON_RUNS,
  MAX_DISCLOSURES,
  MAX_COMPARISON_LIMITATIONS,
  MAX_COMPARISON_PARTICIPANTS,
  MAX_DELTAS,
  MAX_DATA_LABELS,
  MAX_ID_SUFFIX_LENGTH,
  MAX_S3_KEY_LENGTH,
} from '../constants/bounds.js';
import { parseContract } from '../validate.js';

describe('Feature: data-contracts, comparison and AI constants (11.4)', () => {
  it('BETTER_DIRECTION maps each D-02 metric to its better direction (13.7)', () => {
    expect(BETTER_DIRECTION).toEqual({
      meanTravelTimeSeconds: 'LOWER',
      meanWaitingTimeSeconds: 'LOWER',
      totalDelaySeconds: 'LOWER',
      throughputVehicles: 'HIGHER',
      meanStopCount: 'LOWER',
    });
  });

  it('BETTER_DIRECTION has exactly one key per D-02 metric and is frozen (13.7)', () => {
    expect(Object.keys(BETTER_DIRECTION).sort()).toEqual([...D02_METRICS].sort());
    expect(Object.isFrozen(BETTER_DIRECTION)).toBe(true);
  });

  it('COMPARISON_KINDS is exactly STREET_CHANGE and DEMAND (5.8)', () => {
    expect(COMPARISON_KINDS).toEqual(['STREET_CHANGE', 'DEMAND']);
    expect(Object.isFrozen(COMPARISON_KINDS)).toBe(true);
  });

  it('PLANNING_LOCALES is exactly es-MX and en-US (14.7)', () => {
    expect(PLANNING_LOCALES).toEqual(['es-MX', 'en-US']);
    expect(Object.isFrozen(PLANNING_LOCALES)).toBe(true);
  });
});

describe('Feature: data-contracts, CreatePlanningRequest rejections (11.4)', () => {
  /** A CreatePlanningRequest that is valid except for the one defect under test. */
  function baseRequest(): Record<string, unknown> {
    return {
      scenarioId: 'scn-zonario01',
      areaId: 'area-zonario',
      sourceScenarioVersionId: 'v000001',
      goal: 'reduce_travel_time',
      locale: 'es-MX',
    };
  }

  it('without scenarioId fails at /scenarioId with REQUIRED (14.8)', () => {
    const input = baseRequest();
    delete input.scenarioId;
    const result = parseContract('CreatePlanningRequest', input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.code).toBe('VALIDATION_ERROR');
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/scenarioId', 'REQUIRED'],
    ]);
  });

  // Each server-owned property is rejected as an undeclared property (14.9).
  it.each(['projectId', 'createdBy', 'role', 'status', 'requestId'])(
    'rejects the server-owned property %s as undeclared (14.9)',
    (property) => {
      const input = { ...baseRequest(), [property]: 'x' };
      const result = parseContract('CreatePlanningRequest', input);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.code).toBe('VALIDATION_ERROR');
      expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
        [`/${property}`, 'UNDECLARED_PROPERTY'],
      ]);
    },
  );
});

describe('Feature: data-contracts, maximum-size ComparisonResult (R-15, 11.4)', () => {
  /** An ID of the given prefix at its maximum suffix length. */
  function maxId(prefix: string, index: number): string {
    const head = `${prefix}-${String(index)}`;
    const padLength = prefix.length + 1 + MAX_ID_SUFFIX_LENGTH - head.length;
    return `${prefix}-${'a'.repeat(padLength)}${String(index)}`;
  }

  /** An S3 key at the maximum key length, ending in the run id so keys stay distinct. */
  function maxKey(runId: string): string {
    const tail = `/${runId}.json`;
    return `${'k'.repeat(MAX_S3_KEY_LENGTH - tail.length)}${tail}`;
  }

  const SHA = `sha256:${'0'.repeat(64)}`;

  /**
   * A comparable STREET_CHANGE ComparisonResult at the maximum of every bounded
   * array: MAX_COMPARISON_RUNS candidates, MAX_DELTAS deltas (one per run per
   * metric), MAX_DISCLOSURES disclosures, MAX_COMPARISON_LIMITATIONS limitations,
   * MAX_COMPARISON_PARTICIPANTS provenance entries and MAX_DATA_LABELS labels.
   * demandTotals is absent because a street-change comparison must omit it
   * (RF-31). Strings are built at their maxima so the document is as large as the
   * contract allows.
   */
  function maximalComparisonResult(): Record<string, unknown> {
    const baselineRunId = maxId('run', 0);
    const candidateRunIds = Array.from({ length: MAX_COMPARISON_RUNS }, (_, i) =>
      maxId('run', i + 1),
    );

    // One delta per candidate per D-02 metric: MAX_COMPARISON_RUNS * 5 = MAX_DELTAS.
    const deltas = candidateRunIds.flatMap((candidateRunId) =>
      D02_METRICS.map((metric) => {
        const baseline = 100;
        const candidate = 110;
        const delta = candidate - baseline;
        return {
          candidateRunId,
          metric,
          unit: METRIC_UNITS[metric],
          baseline,
          candidate,
          delta,
          deltaPercent: (delta / baseline) * 100,
          betterDirection: BETTER_DIRECTION[metric],
          outcome:
            BETTER_DIRECTION[metric] === 'HIGHER' ? 'IMPROVED' : 'REGRESSED',
        };
      }),
    );

    // Two disclosures per candidate run: MAX_COMPARISON_RUNS * 2 = MAX_DISCLOSURES.
    const disclosures = candidateRunIds.flatMap((runId) => [
      { code: 'SAME_SCENARIO_VERSION', runId },
      {
        code: 'UNROUTABLE_TRIPS_DIFFER',
        runId,
        baseline: { requestedTrips: 100, routedTrips: 90, unroutableTrips: 10 },
        candidate: { requestedTrips: 100, routedTrips: 95, unroutableTrips: 5 },
      },
    ]);

    function provenanceEntry(
      runId: string,
      role: 'BASELINE' | 'CANDIDATE',
      versionId: string,
    ): Record<string, unknown> {
      return {
        runId,
        role,
        scenarioId: maxId('scn', 0),
        scenarioVersionId: versionId,
        resultManifestS3Key: maxKey(`${runId}-manifest`),
        metricsKey: maxKey(`${runId}-metrics`),
        metricsChecksum: SHA,
        runFingerprint: SHA,
        networkRevisionId: maxId('net', 0),
        demandRevisionId: maxId('demand', 0),
        seed: 2_147_483_647,
        durationSeconds: 7_200,
        sumoVersion: '1.20.0',
      };
    }

    const provenance = [
      provenanceEntry(baselineRunId, 'BASELINE', 'v000001'),
      ...candidateRunIds.map((runId, i) =>
        provenanceEntry(runId, 'CANDIDATE', `v${String(i + 2).padStart(6, '0')}`),
      ),
    ];

    return {
      schemaVersion: '1.0.0',
      comparisonId: maxId('cmp', 0),
      projectId: maxId('prj', 0),
      comparisonKind: 'STREET_CHANGE',
      baselineRunId,
      comparisonRunIds: candidateRunIds,
      comparable: true,
      mismatches: [],
      deltas,
      disclosures,
      limitations: [{ code: 'SINGLE_SEED', seed: 2_147_483_647 }],
      provenance,
      labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
      correlationId: '11111111-2222-3333-4444-555555555555',
      createdAt: '9999-12-31T23:59:59.999Z',
    };
  }

  it('hits every bounded-array maximum and parses as a valid ComparisonResult', () => {
    const input = maximalComparisonResult();
    const result = parseContract('ComparisonResult', input);
    expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const value: ComparisonResult = result.value;
    expect(value.comparisonRunIds).toHaveLength(MAX_COMPARISON_RUNS);
    expect(value.deltas).toHaveLength(MAX_DELTAS);
    expect(value.disclosures).toHaveLength(MAX_DISCLOSURES);
    expect(value.limitations).toHaveLength(MAX_COMPARISON_LIMITATIONS);
    expect(value.provenance).toHaveLength(MAX_COMPARISON_PARTICIPANTS);
    expect(value.labels).toHaveLength(MAX_DATA_LABELS);
    expect(value.demandTotals).toBeUndefined();
  });

  it('records the maximum-size byte count (R-15)', () => {
    const input = maximalComparisonResult();
    const bytes = Buffer.byteLength(canonicalJson(input), 'utf8');
    // R-15: the document lives in S3, not DynamoDB, so this is recorded, not
    // asserted against the 32 KB metadata limit. A positive, finite size is the
    // only invariant.
    expect(bytes).toBeGreaterThan(0);
    console.log(`R-15 maximum-size ComparisonResult canonical byte count: ${String(bytes)}`);
  });
});
