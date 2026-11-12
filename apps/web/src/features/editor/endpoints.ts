// Editor endpoints (design "Editor endpoints"). Declared inside the feature with the shell's
// `defineEndpoint`; only GET and POST, and no update or delete route for zone sets or scenario
// versions (Requirements 11.4, 13.1, 19.15, 20.15). Every request and response is a registered
// contract; no shape is declared here.
import { CandidateIdSchema, ID_SCHEMAS, VersionIdSchema, type ContractOf } from '@simtj/contracts';
import { z } from 'zod';
import { defineEndpoint } from '../../shared';

const project = { projectId: ID_SCHEMAS.prj } as const;
const scenario = { ...project, scenarioId: ID_SCHEMAS.scn } as const;
const version = { ...scenario, versionId: VersionIdSchema } as const;
const area = { ...project, areaId: ID_SCHEMAS.area } as const;
const revision = { ...area, networkRevisionId: ID_SCHEMAS.net } as const;
const artifactRole = { ...revision, role: z.string().regex(/^(roads|networkIdIndex)$/) } as const;
const PROJECT = '/projects/{projectId}';
const SCENARIO = `${PROJECT}/scenarios/{scenarioId}`;
const VERSION = `${SCENARIO}/versions/{versionId}`;
const AREA = `${PROJECT}/areas/{areaId}`;
const REVISION = `${AREA}/revisions/{networkRevisionId}`;

export const scenariosList = defineEndpoint<undefined, ContractOf<'ScenarioPage'>>({
  id: 'scenarios.list',
  method: 'GET',
  path: `${PROJECT}/scenarios`,
  params: project,
  response: 'ScenarioPage',
  success: [200],
  cache: false,
});
export const scenariosGet = defineEndpoint<undefined, ContractOf<'Scenario'>>({
  id: 'scenarios.get',
  method: 'GET',
  path: SCENARIO,
  params: scenario,
  response: 'Scenario',
  success: [200],
  cache: false,
});

export const versionsGet = defineEndpoint<undefined, ContractOf<'ScenarioVersion'>>({
  id: 'versions.get',
  method: 'GET',
  path: VERSION,
  params: version,
  response: 'ScenarioVersion',
  success: [200],
  cache: false,
});

export const versionsArtifact = defineEndpoint<undefined, ContractOf<'PresignedArtifact'>>({
  id: 'versions.artifact',
  method: 'GET',
  path: `${VERSION}/artifacts/interventions`,
  params: version,
  response: 'PresignedArtifact',
  success: [200],
  cache: false,
});

export const versionsCreate = defineEndpoint<
  ContractOf<'CreateScenarioVersionRequest'>,
  ContractOf<'ScenarioVersion'>
>({
  id: 'versions.create',
  method: 'POST',
  path: `${SCENARIO}/versions`,
  params: scenario,
  request: 'CreateScenarioVersionRequest',
  response: 'ScenarioVersion',
  success: [201],
});

export const versionsDemandSwitch = defineEndpoint<
  ContractOf<'DemandSwitchRequest'>,
  ContractOf<'ScenarioVersion'>
>({
  id: 'versions.demandSwitch',
  method: 'POST',
  path: `${VERSION}/demand-switch`,
  params: version,
  request: 'DemandSwitchRequest',
  response: 'ScenarioVersion',
  success: [201],
});

export const fixtureBoundaryGet = defineEndpoint<undefined, ContractOf<'FixtureBoundaryResponse'>>({
  id: 'fixtureBoundary.get',
  method: 'GET',
  path: '/fixture-boundary',
  response: 'FixtureBoundaryResponse',
  success: [200],
});

export const areasGet = defineEndpoint<undefined, ContractOf<'StudyArea'>>({
  id: 'areas.get',
  method: 'GET',
  path: AREA,
  params: area,
  response: 'StudyArea',
  success: [200],
  cache: false,
});

export const areasCreate = defineEndpoint<
  ContractOf<'CreateStudyAreaRequest'>,
  ContractOf<'StudyArea'>
>({
  id: 'areas.create',
  method: 'POST',
  path: `${PROJECT}/areas`,
  params: project,
  request: 'CreateStudyAreaRequest',
  response: 'StudyArea',
  success: [201, 202],
});

export const networkArtifact = defineEndpoint<undefined, ContractOf<'PresignedArtifact'>>({
  id: 'network.artifact',
  method: 'GET',
  path: `${REVISION}/artifacts/{role}`,
  params: artifactRole,
  response: 'PresignedArtifact',
  success: [200],
  cache: false,
});

export const networkFeatureIndex = defineEndpoint<undefined, ContractOf<'PresignedArtifact'>>({
  id: 'network.featureIndex',
  method: 'GET',
  path: `${REVISION}/feature-index`,
  params: revision,
  response: 'PresignedArtifact',
  success: [200],
  cache: false,
});

export const zoneSetsCreate = defineEndpoint<
  ContractOf<'CreateZoneSetRequest'>,
  ContractOf<'ZoneSetPointer'>
>({
  id: 'zoneSets.create',
  method: 'POST',
  path: `${AREA}/zone-sets`,
  params: area,
  request: 'CreateZoneSetRequest',
  response: 'ZoneSetPointer',
  success: [201],
});

export const demandBuildsCreate = defineEndpoint<
  ContractOf<'CreateDemandBuildRequest'>,
  ContractOf<'DemandBuild'>
>({
  id: 'demandBuilds.create',
  method: 'POST',
  path: `${PROJECT}/demand-builds`,
  params: project,
  request: 'CreateDemandBuildRequest',
  response: 'DemandBuild',
  success: [202, 201],
});

export const demandBuildsGet = defineEndpoint<undefined, ContractOf<'DemandBuild'>>({
  id: 'demandBuilds.get',
  method: 'GET',
  path: `${PROJECT}/demand-builds/{demandBuildId}`,
  params: { ...project, demandBuildId: ID_SCHEMAS.dbuild },
  response: 'DemandBuild',
  success: [200],
  cache: false,
});

export const demandRevisionsGet = defineEndpoint<undefined, ContractOf<'DemandPointerView'>>({
  id: 'demandRevisions.get',
  method: 'GET',
  path: `${PROJECT}/demand-revisions/{demandRevisionId}`,
  params: { ...project, demandRevisionId: ID_SCHEMAS.demand },
  response: 'DemandPointerView',
  success: [200],
  cache: false,
});

export const proposalsApprove = defineEndpoint<
  ContractOf<'ApproveCandidateRequest'>,
  ContractOf<'ScenarioVersion'>
>({
  id: 'proposals.approve',
  method: 'POST',
  path: `${PROJECT}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`,
  params: { ...project, proposalId: ID_SCHEMAS.prop, candidateId: CandidateIdSchema },
  request: 'ApproveCandidateRequest',
  response: 'ScenarioVersion',
  success: [201],
});

export const planningCreate = defineEndpoint<
  ContractOf<'CreatePlanningRequest'>,
  ContractOf<'PlanningRequestAccepted'>
>({
  id: 'planning.create',
  method: 'POST',
  path: `${PROJECT}/ai/planning-requests`,
  params: project,
  request: 'CreatePlanningRequest',
  response: 'PlanningRequestAccepted',
  success: [202, 200],
});
export const planningGet = defineEndpoint<undefined, ContractOf<'PlanningRequestView'>>({
  id: 'planning.get',
  method: 'GET',
  path: `${PROJECT}/ai/planning-requests/{requestId}`,
  params: { ...project, requestId: ID_SCHEMAS.req },
  response: 'PlanningRequestView',
  success: [200],
  cache: false,
});
/**
 * Rows of the design table that need a contract `@simtj/contracts` does not register yet. They are
 * not declared here (no shape is invented locally); `contract-prerequisites.test.ts` names each
 * gap, and the rows land with the contracts PR (G-03).
 */
export const PENDING_ENDPOINTS = Object.freeze([
  { id: 'scenarios.create', needs: 'CreateScenarioResponse', gap: 'G-03' },
  { id: 'areas.list', needs: 'StudyAreaPage', gap: 'G-03' },
  { id: 'zoneSets.list', needs: 'ZoneSetPage', gap: 'G-03' },
  { id: 'zoneSets.get', needs: 'ZoneSetWithManifest', gap: 'G-03' },
  { id: 'zoneSets.artifact', needs: 'PresignedArtifact route (geo)', gap: 'G-03' },
  { id: 'demandRevisions.list', needs: 'DemandRevisionPage', gap: 'G-03' },
  { id: 'demandRevisions.artifact', needs: 'PresignedArtifact route (geo)', gap: 'G-03' },
] as const);

export const editorEndpoints = {
  scenarios: { get: scenariosGet, list: scenariosList },
  versions: {
    get: versionsGet,
    artifact: versionsArtifact,
    create: versionsCreate,
    demandSwitch: versionsDemandSwitch,
  },
  fixtureBoundary: { get: fixtureBoundaryGet },
  areas: { get: areasGet, create: areasCreate },
  network: { artifact: networkArtifact, featureIndex: networkFeatureIndex },
  zoneSets: { create: zoneSetsCreate },
  demandBuilds: { create: demandBuildsCreate, get: demandBuildsGet },
  demandRevisions: { get: demandRevisionsGet },
  planning: { create: planningCreate, get: planningGet },
  proposals: { approve: proposalsApprove },
} as const;
