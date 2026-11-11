// Hand-written, fully deterministic RunSnapshots for the algorithm drift snapshot and
// for examples that must not depend on a generator. Parsed through the contracts.
import {
  D02_METRICS,
  parseContract,
  runMetricsKey,
  runResultManifestKey,
  type D02Metric,
} from '@simtj/contracts';
import type { RunSnapshot } from '../engine/snapshots.js';

const zeros = { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 };
const classes = [
  'passenger',
  'taxi',
  'motorcycle',
  'delivery',
  'truck',
  'trailer',
  'coach',
  'bicycle',
];
const sha = (c: string): string => `sha256:${c.repeat(64)}`;

export interface FixedOptions {
  n: number;
  projectId?: string;
  scenarioVersionId?: string;
  networkRevisionId?: string;
  demandRevisionId?: string;
  seed?: number;
  durationSeconds?: number;
  sumoVersion?: string;
  interventionsChecksum?: string;
  unroutable?: number;
  metrics?: Partial<Record<D02Metric, number>>;
}

const pad = (n: number): string => String(n).padStart(26, '0');

export function fixedSnapshot(o: FixedOptions): RunSnapshot {
  const runId = `run-${pad(o.n)}`;
  const projectId = o.projectId ?? 'prj-00000000000000000000000001';
  const scenarioVersionId = o.scenarioVersionId ?? 'v000001';
  const networkRevisionId = o.networkRevisionId ?? 'net-00000000000000000000000001';
  const demandRevisionId = o.demandRevisionId ?? 'demand-00000000000000000000000001';
  const seed = o.seed ?? 42;
  const durationSeconds = o.durationSeconds ?? 3600;
  const metricsKey = runMetricsKey({ projectId, runId });
  const unroutable = o.unroutable ?? 0;
  const per = Object.fromEntries(
    classes.map((c, i) => [
      c,
      i === 0
        ? { requestedTrips: 100 + unroutable, routedTrips: 100, unroutableTrips: unroutable }
        : zeros,
    ]),
  );
  const metrics = Object.fromEntries(
    D02_METRICS.map((m, i) => [m, o.metrics?.[m] ?? 10 * (i + 1)]),
  ) as Record<D02Metric, number>;
  const run = parseContract('Run', {
    schemaVersion: '1.0.0',
    runId,
    projectId,
    scenarioId: 'scn-00000000000000000000000001',
    scenarioVersionId,
    networkRevisionId,
    demandRevisionId,
    seed,
    durationSeconds,
    status: 'SUCCEEDED',
    idempotencyKey: 'idem-0000000000000000',
    correlationId: '00000000-0000-4000-8000-000000000001',
    createdBy: '00000000-0000-4000-8000-000000000002',
    createdAt: '2026-11-12T18:00:00.000Z',
    updatedAt: '2026-11-12T18:05:00.000Z',
    resultManifestS3Key: runResultManifestKey({ projectId, runId }),
    runFingerprint: sha('1'),
  });
  const manifest = parseContract('ResultManifest', {
    schemaVersion: '1.0.0',
    runId,
    status: 'SUCCEEDED',
    sumoVersion: o.sumoVersion ?? '1.24.0',
    scenarioVersionId,
    networkRevisionId,
    demandRevisionId,
    seed,
    durationSeconds,
    runFingerprint: sha('1'),
    correlationId: '00000000-0000-4000-8000-000000000001',
    labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
    metricsKey,
    trajectoryKeys: [`projects/${projectId}/runs/${runId}/outputs/trajectory-0.json`],
    artifactChecksums: [
      { s3Key: metricsKey, checksum: sha('2') },
      {
        s3Key: `projects/${projectId}/runs/${runId}/outputs/trajectory-0.json`,
        checksum: sha('3'),
      },
    ],
    sumoConfigChecksum: sha('4'),
    routability: {
      requestedTrips: 100 + unroutable,
      routedTrips: 100,
      unroutableTrips: unroutable,
      byVehicleClass: per,
    },
    teleportCount: 0,
    vehicleCounts: { inserted: 0, arrived: 0, running: 0, waiting: 0, arrivedTransitBuses: 0 },
    stageTimings: {
      patchApplySeconds: 0,
      rerouteSeconds: 0,
      simulationSeconds: 0,
      uploadSeconds: 0,
    },
    candidateIdMapKey: `projects/${projectId}/runs/${runId}/outputs/candidate-id-map.json`,
  });
  const version = parseContract('ScenarioVersion', {
    schemaVersion: '1.0.0',
    versionId: scenarioVersionId,
    scenarioId: 'scn-00000000000000000000000001',
    projectId,
    parentVersionId: scenarioVersionId === 'v000001' ? null : 'v000001',
    networkRevisionId,
    demandRevisionId,
    interventionsS3Key: `projects/${projectId}/scenarios/scn-00000000000000000000000001/versions/${scenarioVersionId}/interventions.json`,
    interventionsChecksum: o.interventionsChecksum ?? sha('5'),
    operationCount: 0,
    createdBy: { kind: 'USER', userId: '00000000-0000-4000-8000-000000000002' },
    createdAt: '2026-11-12T17:00:00.000Z',
    status: 'READY',
  });
  const m = parseContract('RunMetrics', { schemaVersion: '1.0.0', runId, ...metrics });
  if (!run.ok || !manifest.ok || !version.ok || !m.ok) {
    throw new Error(
      `fixed snapshot invalid: ${JSON.stringify([run, manifest, version, m].map((r) => (r.ok ? null : r.issues)))}`,
    );
  }
  return {
    run: run.value,
    manifest: manifest.value,
    metrics: m.value,
    metricsChecksum: sha('2'),
    version: version.value,
  };
}
