// Property 18 (design "Correctness Properties"; Requirements 10.3, 10.4, 10.8,
// 11.6, 24.26, 24.27): a `Run`, `ResultManifest`, `run.completed` event or
// `DemandBuild` is accepted exactly when the status-coupling rule of RF-07,
// RF-08, RF-09 or RF-22 holds. For each, the generator draws a status and an
// independent presence pattern of the status-dependent fields, then compares
// `parseContract` acceptance with a reference predicate written from the
// requirement text. Every other field is held valid, so acceptance turns only on
// the coupling.
//
// Validates: Requirements 10.3, 10.4, 10.8, 11.6, 24.26, 24.27

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { RUN_STATUSES } from './lifecycle.js';

const UUID = '11111111-2222-3333-4444-555555555555';
const FINGERPRINT = `sha256:${'0'.repeat(64)}`;
const S3 = 'projects/prj-tijuana/runs/run-zonario01/x.json';

const present = fc.boolean();

// --- Run (RF-07): SUCCEEDED needs manifest key + fingerprint; failure iff FAILED.
const runBase = {
  schemaVersion: '1.0.0',
  runId: 'run-zonario01',
  projectId: 'prj-tijuana',
  scenarioId: 'scn-zonario',
  scenarioVersionId: 'v000002',
  networkRevisionId: 'net-zonario01',
  demandRevisionId: 'demand-rush01',
  seed: 42,
  durationSeconds: 600,
  idempotencyKey: 'idem-0123456789abcdef',
  correlationId: UUID,
  createdBy: UUID,
  createdAt: '2026-11-01T09:00:00Z',
  updatedAt: '2026-11-01T09:05:00Z',
};

// --- ResultManifest (RF-08): SUCCEEDED needs metricsKey, >=1 trajectory key and
// a checksum per required key. Labels always both so only the SUCCEEDED coupling varies.
const manifestBase = {
  schemaVersion: '1.0.0',
  runId: 'run-zonario01',
  sumoVersion: '1.20.0',
  scenarioVersionId: 'v000002',
  networkRevisionId: 'net-zonario01',
  demandRevisionId: 'demand-rush01',
  seed: 42,
  durationSeconds: 600,
  runFingerprint: FINGERPRINT,
  correlationId: UUID,
  labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
  // The A-03 / A-13 run details every manifest carries, held valid so only the coupling varies.
  sumoConfigChecksum: `sha256:${'5'.repeat(64)}`,
  routability: {
    requestedTrips: 0,
    routedTrips: 0,
    unroutableTrips: 0,
    byVehicleClass: Object.fromEntries(
      ['passenger', 'taxi', 'motorcycle', 'delivery', 'truck', 'trailer', 'coach', 'bicycle'].map(
        (vehicleClass) => [vehicleClass, { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 }],
      ),
    ),
  },
  teleportCount: 0,
  vehicleCounts: { inserted: 0, arrived: 0, running: 0, waiting: 0, arrivedTransitBuses: 0 },
  stageTimings: {
    patchApplySeconds: 0,
    rerouteSeconds: 0,
    simulationSeconds: 0,
    uploadSeconds: 0,
  },
  candidateIdMapKey: 'projects/prj-tijuana/runs/run-zonario01/outputs/candidate-id-map.json',
};

describe('Feature: data-contracts', () => {
  it('Property 18: Status-coupled fields (Validates: Requirements 10.3, 10.4, 10.8, 11.6, 24.26, 24.27)', () => {
    // Run (RF-07, 10.3, 10.4).
    fc.assert(
      fc.property(
        fc.constantFrom(...RUN_STATUSES),
        present,
        present,
        present,
        (status, hasManifestKey, hasFingerprint, hasFailure) => {
          const doc: Record<string, unknown> = { ...runBase, status };
          if (hasManifestKey) doc['resultManifestS3Key'] = S3;
          if (hasFingerprint) doc['runFingerprint'] = FINGERPRINT;
          if (hasFailure)
            doc['failure'] = { category: 'SUMO_ERROR', code: 'DEMAND_TOOL_FAILED', message: 'x' };

          const succeededOk = status !== 'SUCCEEDED' || (hasManifestKey && hasFingerprint);
          const failureOk = (status === 'FAILED') === hasFailure;
          const expected = succeededOk && failureOk;
          expect(parseContract('Run', doc).ok).toBe(expected);
        },
      ),
    );

    // ResultManifest (RF-08, 10.8). Status drawn from the three terminal states.
    fc.assert(
      fc.property(
        fc.constantFrom('SUCCEEDED', 'FAILED', 'CANCELLED'),
        present,
        present,
        present,
        (status, hasMetricsKey, hasTrajectoryKey, hasChecksums) => {
          const metricsKey = 'projects/prj-tijuana/runs/run-zonario01/metrics.json';
          const trajectoryKey = 'projects/prj-tijuana/runs/run-zonario01/trajectory-0.json';
          const doc: Record<string, unknown> = {
            ...manifestBase,
            status,
            trajectoryKeys: hasTrajectoryKey ? [trajectoryKey] : [],
            artifactChecksums: hasChecksums
              ? [
                  { s3Key: metricsKey, checksum: `sha256:${'1'.repeat(64)}` },
                  { s3Key: trajectoryKey, checksum: `sha256:${'2'.repeat(64)}` },
                ]
              : [],
          };
          if (hasMetricsKey) doc['metricsKey'] = metricsKey;

          // RF-08 SUCCEEDED coupling: metricsKey present, >=1 trajectory key, and
          // a checksum for the metrics key and every trajectory key.
          const expected =
            status !== 'SUCCEEDED' ||
            (hasMetricsKey && hasTrajectoryKey && hasChecksums);
          expect(parseContract('ResultManifest', doc).ok).toBe(expected);
        },
      ),
    );

    // run.completed (RF-09, 11.6): manifest key iff SUCCEEDED, failureCategory iff FAILED.
    fc.assert(
      fc.property(
        fc.constantFrom('SUCCEEDED', 'FAILED', 'CANCELLED'),
        present,
        present,
        (status, hasManifestKey, hasCategory) => {
          const doc: Record<string, unknown> = {
            schemaVersion: '1.0.0',
            eventId: 'ev-001',
            runId: 'run-zonario01',
            sequence: 1,
            type: 'run.completed',
            occurredAt: '2026-11-01T09:00:00Z',
            correlationId: UUID,
            status,
          };
          if (hasManifestKey) doc['resultManifestS3Key'] = S3;
          if (hasCategory) doc['failureCategory'] = 'SUMO_ERROR';

          const manifestOk = (status === 'SUCCEEDED') === hasManifestKey;
          const categoryOk = (status === 'FAILED') === hasCategory;
          expect(parseContract('RunEvent', doc).ok).toBe(manifestOk && categoryOk);
        },
      ),
    );

    // DemandBuild (RF-22, 24.26, 24.27): demandRevisionId iff READY, failure iff FAILED.
    fc.assert(
      fc.property(
        fc.constantFrom('PENDING', 'BUILDING', 'READY', 'FAILED'),
        present,
        present,
        (status, hasRevision, hasFailure) => {
          const doc: Record<string, unknown> = {
            schemaVersion: '1.0.0',
            demandBuildId: 'dbuild-001',
            projectId: 'prj-tijuana',
            zoneSetRevisionId: 'zones-001',
            networkRevisionId: 'net-zonario01',
            inputsS3Key: 'projects/prj-tijuana/demand-builds/dbuild-001/inputs.json',
            status,
            synthetic: true,
            dataLabel: 'SYNTHETIC_DEMAND',
            createdBy: UUID,
            correlationId: UUID,
            createdAt: '2026-11-01T09:00:00Z',
          };
          if (hasRevision) doc['demandRevisionId'] = 'demand-rush01';
          if (hasFailure)
            doc['failure'] = { code: 'DEMAND_TOOL_FAILED', message: 'x', retryable: false };

          const revisionOk = (status === 'READY') === hasRevision;
          const failureOk = (status === 'FAILED') === hasFailure;
          expect(parseContract('DemandBuild', doc).ok).toBe(revisionOk && failureOk);
        },
      ),
    );
  });
});
