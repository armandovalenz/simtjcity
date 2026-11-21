// G5 approval test (Requirements 23.1 to 23.12). Seeds in-memory ports from the committed Zona Río
// reference network and the read-only G5 handoff bundle of the planning agent
// (services/agents/planning/evals/g5, a RECORDED model: no Bedrock, AgentCore or AWS call made it;
// demand is synthetic). Approves `cand-a` through the PRODUCTION route, with the real
// `@simtj/scenario-engine` validator, not an injected fake.
import { readFileSync } from 'node:fs';
import {
  canonicalJson,
  mergeCandidateOperations,
  networkBoundaryKey,
  networkFeatureIndexKey,
  networkIdIndexKey,
  networkRoadsKey,
  parseContract,
  scenarioInterventionsKey,
  sha256Hex,
  type NetworkIdIndex,
  type ScenarioVersion,
  type StudyArea,
} from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import { buildNetworkContext, validatePatchSet } from '@simtj/scenario-engine';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  asAdmin,
  harness,
  json,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import { scenarioToItem, scenarioVersionToItem, studyAreaToItem } from '../store/items.js';
import { approveCandidateRoute } from './approval.js';

const ROOT = new URL('../../../../', import.meta.url);
const G5 = new URL('services/agents/planning/evals/g5/fixtures/', ROOT);
const REF = new URL('fixtures/zona-rio/reference/', ROOT);
const readBytes = (url: URL): Buffer => readFileSync(url);
const readJson = (url: URL): unknown => JSON.parse(readBytes(url).toString('utf8'));

interface ApproveFixture {
  projectId: string;
  proposalId: string;
  candidateId: string;
  body: { expectedHeadVersionId: string };
  headers: Record<string, string>;
}
const approveFx = readJson(new URL('approve-request.json', G5)) as ApproveFixture;
const pointerFx = readJson(new URL('proposal-pointer.json', G5)) as Record<string, unknown>;
const resultBytes = readBytes(new URL('result.json', G5));

const PROJECT = approveFx.projectId;
const AREA = 'area-fixture-zona-rio';
const NET = 'net-fixture-zona-rio-v1';
const DEMAND = 'demand-fixture-zona-rio-v1';
const SCENARIO = String(pointerFx['scenarioId']);
const T0 = '2026-11-01T12:00:00.000Z';

async function seed(h: Harness): Promise<void> {
  await seedProject(h, PROJECT, T0);
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  const boundary = readBytes(new URL('fixtures/zona-rio/boundary.geojson', ROOT));
  await h.ports.blob.putImmutable(networkBoundaryKey(net), boundary, 'application/geo+json');
  await h.ports.blob.putImmutable(
    networkRoadsKey(net),
    readBytes(new URL('roads.geojson', REF)),
    'application/geo+json',
  );
  await h.ports.blob.putImmutable(
    networkIdIndexKey(net),
    readBytes(new URL('network-id-index.json', REF)),
    'application/json',
  );
  await h.ports.blob.putImmutable(
    networkFeatureIndexKey(net),
    readBytes(new URL('feature-index.json', REF)),
    'application/json',
  );
  const area: StudyArea = {
    schemaVersion: '1.0.0',
    areaId: AREA,
    projectId: PROJECT,
    name: 'Zona Rio reference',
    boundary: JSON.parse(boundary.toString('utf8')) as StudyArea['boundary'],
    bboxWgs84: [-117.025, 32.52, -117.01, 32.53],
    boundaryS3Key: networkBoundaryKey(net),
    status: 'READY',
    networkRevisionId: NET,
  };
  await h.ports.db.put(studyAreaToItem(area));
  // Source_Version v000001: the unmodified fixture baseline (no operations).
  const patchSet = { schemaVersion: '1.0.0', baseNetworkRevisionId: NET, operations: [] };
  const sourceBytes = Buffer.from(canonicalJson(patchSet), 'utf8');
  const sourceKey = scenarioInterventionsKey({
    projectId: PROJECT,
    scenarioId: SCENARIO,
    scenarioVersionId: 'v000001',
  });
  await h.ports.blob.putImmutable(sourceKey, sourceBytes, 'application/json');
  const source: ScenarioVersion = {
    schemaVersion: '1.0.0',
    versionId: 'v000001',
    scenarioId: SCENARIO,
    projectId: PROJECT,
    parentVersionId: null,
    networkRevisionId: NET,
    demandRevisionId: DEMAND,
    interventionsS3Key: sourceKey,
    interventionsChecksum: `sha256:${sha256Hex(sourceBytes)}`,
    operationCount: 0,
    createdBy: { kind: 'USER', userId: ADMIN_SUB },
    createdAt: T0,
    status: 'READY',
  };
  await h.ports.db.put(
    scenarioToItem({
      schemaVersion: '1.0.0',
      scenarioId: SCENARIO,
      projectId: PROJECT,
      areaId: AREA,
      networkRevisionId: NET,
      name: 'Zona Rio A',
      headVersionId: 'v000001',
      createdBy: ADMIN_SUB,
      createdAt: T0,
    }),
  );
  await h.ports.db.put(scenarioVersionToItem(source));
  // The recorded Proposal_Artifact and its pointer, byte for byte.
  await h.ports.blob.putImmutable(
    String(pointerFx['resultS3Key']),
    resultBytes,
    'application/json',
  );
  await h.ports.db.put({ ...pointerFx });
}

const approve = (headers: Record<string, string>) =>
  asAdmin({
    path: {
      projectId: approveFx.projectId,
      proposalId: approveFx.proposalId,
      candidateId: approveFx.candidateId,
    },
    body: approveFx.body,
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
  });

describe('G5: approve cand-a from the recorded planning bundle on the Zona Río fixture', () => {
  let h: Harness;
  beforeAll(async () => {
    h = harness();
    await seed(h);
  });

  it('the bundle is internally consistent (artifact checksum matches the pointer)', () => {
    expect(`sha256:${sha256Hex(resultBytes)}`).toBe(pointerFx['resultChecksum']);
  });

  it('validatePatchSet returns valid:true on the merged operations against the fixture network', () => {
    const proposal = parseContract('PlanningProposal', JSON.parse(resultBytes.toString('utf8')));
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;
    const candidate = proposal.value.candidates.find((c) => c.candidateId === 'cand-a');
    expect(candidate).toBeDefined();
    const index = readJson(new URL('network-id-index.json', REF)) as NetworkIdIndex;
    const roads = RoadsFeatureCollectionSchema.parse(readJson(new URL('roads.geojson', REF)));
    const built = buildNetworkContext(index, roads);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const result = validatePatchSet(
      {
        schemaVersion: '1.0.0',
        baseNetworkRevisionId: NET,
        operations: mergeCandidateOperations([], candidate?.operations ?? []),
      },
      built.context,
    );
    expect(result.valid).toBe(true);
    expect(result.issues.filter((i) => i.severity === 'ERROR')).toEqual([]);
  });

  it('approves cand-a through the production Approval_Endpoint as AI_APPROVED over v000001 (23.5 to 23.7)', async () => {
    const res = await approveCandidateRoute(approve(approveFx.headers), h.deps);
    expect(res.statusCode, res.body ?? '').toBe(201);
    expect(json(res)).toMatchObject({
      versionId: 'v000002',
      parentVersionId: 'v000001',
      networkRevisionId: NET,
      demandRevisionId: DEMAND,
      operationCount: 1,
      createdBy: {
        kind: 'AI_APPROVED',
        userId: ADMIN_SUB,
        proposalId: approveFx.proposalId,
        candidateId: 'cand-a',
      },
    });
  });

  it('a replay with the same Idempotency-Key returns the same response and creates one version (23.9)', async () => {
    const before = h.ports.db
      .items()
      .filter(
        (i) => String(i['PK']).startsWith('SCENARIO#') && String(i['SK']).startsWith('VERSION#'),
      )
      .map((i) => String(i['SK']))
      .sort();
    const replay = await approveCandidateRoute(approve(approveFx.headers), h.deps);
    expect(replay.statusCode).toBe(201);
    expect(json(replay)['versionId']).toBe('v000002');
    const after = h.ports.db
      .items()
      .filter(
        (i) => String(i['PK']).startsWith('SCENARIO#') && String(i['SK']).startsWith('VERSION#'),
      )
      .map((i) => String(i['SK']))
      .sort();
    expect(after).toEqual(before);
    expect(after).toEqual(['VERSION#v000001', 'VERSION#v000002']);
  });
});
