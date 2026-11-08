// Test support for the approval merge (tasks 18.2 to 18.6): seeds an in-memory
// world with a READY study area, a Network_Id_Index, a scenario whose
// Source_Version holds given operations, and a stored PlanningProposal with its
// Proposal_Pointer. Not part of the build.
import {
  aiResultKey,
  canonicalJson,
  networkIdIndexKey,
  networkRoadsKey,
  scenarioInterventionsKey,
  sha256Hex,
  type Operation,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
} from '@simtj/contracts';
import { scenarioToItem, scenarioVersionToItem, studyAreaToItem } from '../../src/store/items.js';
import { ADMIN_SUB, seedProject, type Harness } from './harness.js';

export const PROJECT = 'prj-01aaaa';
export const OTHER_PROJECT = 'prj-01bbbb';
export const AREA = 'area-01aaaa';
export const NET = 'net-01aaaa';
export const DEMAND = 'demand-01aaaa';
export const SCENARIO = 'scn-01aaaa';
export const PROPOSAL = 'prop-01aaaa';
export const REQUEST = 'req-01aaaa';
export const SOURCE_VERSION = 'v000001';
export const T0 = '2026-01-01T00:00:00.000Z';
export const JSON_TYPE = 'application/json';
export const EDGE_COUNT = 260;

export const edgeId = (i: number): string => `edge-${String(i)}`;
export const reverse = (opId: string, edge: number): Operation => ({
  opId,
  type: 'REVERSE_DIRECTION',
  edgeId: edgeId(edge),
});
export const phase = (
  opId: string,
  junction: number,
  phaseNo: number,
  seconds = 30,
): Operation => ({
  opId,
  type: 'SET_SIGNAL_PHASE',
  junctionId: `j-${String(junction)}`,
  phaseId: `phase-${String(phaseNo)}`,
  durationSeconds: seconds,
});

const enc = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value), 'utf8');
export const checksumOf = (bytes: Uint8Array): `sha256:${string}` => `sha256:${sha256Hex(bytes)}`;

const area: StudyArea = {
  schemaVersion: '1.0.0',
  areaId: AREA,
  projectId: PROJECT,
  name: 'Zona Rio',
  boundary: {
    type: 'Polygon',
    coordinates: [
      [
        [-117.03, 32.52],
        [-117.01, 32.52],
        [-117.01, 32.53],
        [-117.03, 32.53],
        [-117.03, 32.52],
      ],
    ],
  },
  bboxWgs84: [-117.03, 32.52, -117.01, 32.53],
  boundaryS3Key: `projects/${PROJECT}/areas/${AREA}/boundary.geojson`,
  status: 'READY',
  networkRevisionId: NET,
};

const networkIdIndex = {
  schemaVersion: '1.0.0',
  networkRevisionId: NET,
  edgeIds: Array.from({ length: EDGE_COUNT }, (_, i) => edgeId(i)),
  junctionIds: ['j-0', 'j-1'],
  signalizedJunctionIds: [
    { junctionId: 'j-0', phaseIds: ['phase-0', 'phase-1'] },
    { junctionId: 'j-1', phaseIds: ['phase-0', 'phase-1'] },
  ],
  transitStopIds: [],
  transitRouteIds: [],
};

const roads = {
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId: NET,
  transitRoutes: [],
  features: [
    {
      type: 'Feature',
      id: edgeId(0),
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.52],
          [-117.01, 32.53],
        ],
      },
      properties: {
        kind: 'edge',
        fromJunctionId: 'j-0',
        toJunctionId: 'j-1',
        laneCount: 2,
        allowsVehicles: true,
        allowsBus: true,
        inStudyArea: true,
        speedMps: 13.9,
      },
    },
  ],
};

export interface WorldOptions {
  readonly sourceOps: readonly Operation[];
  /** One entry per candidate; candidate ids are `cand-0`, `cand-1`, … */
  readonly candidates: readonly (readonly Operation[])[];
  /** Mutates the stored proposal bytes after the checksum is computed (tamper test). */
  readonly tamperProposal?: boolean;
  /** Mutates the stored Source_Version object after its checksum was recorded. */
  readonly tamperSource?: boolean;
}

export interface World {
  readonly scenario: Scenario;
  readonly source: ScenarioVersion;
  readonly sourceKey: string;
  readonly sourceBytes: Uint8Array;
  readonly proposalKey: string;
}

export const candidateId = (i: number): string => `cand-${String(i)}`;

export async function buildWorld(h: Harness, options: WorldOptions): Promise<World> {
  await seedProject(h, PROJECT, T0);
  await seedProject(h, OTHER_PROJECT, T0);
  await h.ports.db.put(studyAreaToItem(area));
  const net = { projectId: PROJECT, areaId: AREA, networkRevisionId: NET };
  await h.ports.blob.putImmutable(networkIdIndexKey(net), enc(networkIdIndex), JSON_TYPE);
  await h.ports.blob.putImmutable(networkRoadsKey(net), enc(roads), JSON_TYPE);

  const sourcePatchSet = {
    schemaVersion: '1.0.0',
    baseNetworkRevisionId: NET,
    operations: options.sourceOps,
  };
  const sourceBytes = Buffer.from(canonicalJson(sourcePatchSet), 'utf8');
  const sourceKey = scenarioInterventionsKey({
    projectId: PROJECT,
    scenarioId: SCENARIO,
    scenarioVersionId: SOURCE_VERSION,
  });
  await h.ports.blob.putImmutable(
    sourceKey,
    options.tamperSource === true ? Buffer.from(`${canonicalJson(sourcePatchSet)} `) : sourceBytes,
    JSON_TYPE,
  );
  const source: ScenarioVersion = {
    schemaVersion: '1.0.0',
    versionId: SOURCE_VERSION,
    scenarioId: SCENARIO,
    projectId: PROJECT,
    parentVersionId: null,
    networkRevisionId: NET,
    demandRevisionId: DEMAND,
    interventionsS3Key: sourceKey,
    interventionsChecksum: checksumOf(sourceBytes),
    operationCount: options.sourceOps.length,
    createdBy: { kind: 'USER', userId: ADMIN_SUB },
    createdAt: T0,
    status: 'READY',
  };
  const scenario: Scenario = {
    schemaVersion: '1.0.0',
    scenarioId: SCENARIO,
    projectId: PROJECT,
    areaId: AREA,
    networkRevisionId: NET,
    name: 'S1',
    headVersionId: SOURCE_VERSION,
    createdBy: ADMIN_SUB,
    createdAt: T0,
  };
  await h.ports.db.put(scenarioToItem(scenario));
  await h.ports.db.put(scenarioVersionToItem(source));

  const proposal = {
    schemaVersion: '1.0.0',
    proposalId: PROPOSAL,
    projectId: PROJECT,
    sourceScenarioVersionId: SOURCE_VERSION,
    baseNetworkRevisionId: NET,
    goal: 'reduce_travel_time',
    candidates: options.candidates.map((operations, i) => ({
      candidateId: candidateId(i),
      operations,
      rationale: 'Test rationale.',
      assumptions: ['Synthetic demand.'],
      validated: false,
    })),
    requiresUserApproval: true,
    correlationId: '55555555-5555-4555-8555-555555555555',
    createdAt: T0,
  };
  const proposalBytes = Buffer.from(canonicalJson(proposal), 'utf8');
  const proposalKey = aiResultKey({ projectId: PROJECT, requestId: REQUEST });
  await h.ports.blob.putImmutable(
    proposalKey,
    options.tamperProposal === true ? Buffer.from(`${canonicalJson(proposal)} `) : proposalBytes,
    JSON_TYPE,
  );
  await h.ports.db.put({
    PK: `PROPOSAL#${PROPOSAL}`,
    SK: 'META',
    ProjectItemsPK: `PROJECTITEMS#${PROJECT}`,
    projectId: PROJECT,
    scenarioId: SCENARIO,
    requestId: REQUEST,
    resultS3Key: proposalKey,
    resultChecksum: checksumOf(proposalBytes),
  });
  return { scenario, source, sourceKey, sourceBytes, proposalKey };
}
