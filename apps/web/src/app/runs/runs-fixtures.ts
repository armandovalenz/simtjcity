// Test fixtures for the runs list: contract-valid Run and Scenario records. Test use only.
export const PROJECT = 'prj-zona';
const USER = '11111111-2222-3333-4444-555555555555';
export const mkRun = (id: string, scenarioId: string, status: string, createdAt: string) => ({
  schemaVersion: '1.0.0',
  runId: id,
  projectId: PROJECT,
  scenarioId,
  scenarioVersionId: 'v000002',
  networkRevisionId: 'net-osm001',
  demandRevisionId: 'demand-001',
  seed: 42,
  durationSeconds: 900,
  status,
  idempotencyKey: 'idem-0123456789abcdef',
  correlationId: USER,
  createdBy: USER,
  createdAt,
  updatedAt: createdAt,
  ...(status === 'SUCCEEDED'
    ? {
        resultManifestS3Key: 'projects/x/manifest.json',
        runFingerprint: `sha256:${'a'.repeat(64)}`,
      }
    : {}),
  ...(status === 'FAILED'
    ? { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'SUMO stopped.' } }
    : {}),
});
export const mkScenario = (id: string, name: string) => ({
  schemaVersion: '1.0.0',
  scenarioId: id,
  projectId: PROJECT,
  areaId: 'area-zona-rio',
  networkRevisionId: 'net-osm001',
  name,
  headVersionId: 'v000003',
  createdBy: USER,
  createdAt: '2026-10-31T12:00:00Z',
});
