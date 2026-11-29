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
const artifactRole = {
  ...revision,
  role: z.string().regex(/^(roads|networkIdIndex|networkGeometry)$/),
} as const;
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

/**
 * Retry of the default synthetic demand (geospatial-persistence Requirement 30 criterion 12). The
 * request has no body; the response is the `defaultDemand` object (202 for a started job, 200 for
 * an existing one). Not in the contracts route list yet: the path and response follow that criterion.
 */
export const areasDefaultDemand = defineEndpoint<undefined, ContractOf<'DefaultDemand'>>({
  id: 'areas.defaultDemand',
  method: 'POST',
  path: `${AREA}/default-demand`,
  params: area,
  response: 'DefaultDemand',
  success: [202, 200],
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

/** Rejects one Helper proposal candidate (Requirement 17.35). The body is empty and strict. */
export const proposalsReject = defineEndpoint<
  ContractOf<'RejectCandidateRequest'>,
  ContractOf<'CandidateDecision'>
>({
  id: 'proposals.reject',
  method: 'POST',
  path: `${PROJECT}/ai/proposals/{proposalId}/candidates/{candidateId}/reject`,
  params: { ...project, proposalId: ID_SCHEMAS.prop, candidateId: CandidateIdSchema },
  request: 'RejectCandidateRequest',
  response: 'CandidateDecision',
  success: [200],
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
export const scenariosCreate = defineEndpoint<
  ContractOf<'CreateScenarioRequest'>,
  ContractOf<'CreateScenarioResponse'>
>({
  id: 'scenarios.create',
  method: 'POST',
  path: `${PROJECT}/scenarios`,
  params: project,
  request: 'CreateScenarioRequest',
  response: 'CreateScenarioResponse',
  success: [201],
});

export const areasList = defineEndpoint<undefined, ContractOf<'StudyAreaPage'>>({
  id: 'areas.list',
  method: 'GET',
  path: `${PROJECT}/areas`,
  params: project,
  response: 'StudyAreaPage',
  success: [200],
  cache: false,
});

export const zoneSetsList = defineEndpoint<undefined, ContractOf<'ZoneSetPage'>>({
  id: 'zoneSets.list',
  method: 'GET',
  path: `${AREA}/zone-sets`,
  params: area,
  response: 'ZoneSetPage',
  success: [200],
  cache: false,
});

export const zoneSetsGet = defineEndpoint<undefined, ContractOf<'ZoneSetWithManifest'>>({
  id: 'zoneSets.get',
  method: 'GET',
  path: `${AREA}/zone-sets/{zoneSetRevisionId}`,
  params: { ...area, zoneSetRevisionId: ID_SCHEMAS.zones },
  response: 'ZoneSetWithManifest',
  success: [200],
  cache: false,
});

export const zoneSetsArtifact = defineEndpoint<undefined, ContractOf<'PresignedArtifact'>>({
  id: 'zoneSets.artifact',
  method: 'GET',
  path: `${AREA}/zone-sets/{zoneSetRevisionId}/artifacts/{role}`,
  params: {
    ...area,
    zoneSetRevisionId: ID_SCHEMAS.zones,
    role: z.string().regex(/^zonesGeojson$/),
  },
  response: 'PresignedArtifact',
  success: [200],
  cache: false,
});

export const demandRevisionsList = defineEndpoint<undefined, ContractOf<'DemandRevisionPage'>>({
  id: 'demandRevisions.list',
  method: 'GET',
  path: `${PROJECT}/demand-revisions`,
  params: project,
  response: 'DemandRevisionPage',
  success: [200],
  cache: false,
});

export const demandRevisionsArtifact = defineEndpoint<undefined, ContractOf<'PresignedArtifact'>>({
  id: 'demandRevisions.artifact',
  method: 'GET',
  path: `${PROJECT}/demand-revisions/{demandRevisionId}/artifacts/{role}`,
  params: {
    ...project,
    demandRevisionId: ID_SCHEMAS.demand,
    role: z.string().regex(/^(odInputs|manifest)$/),
  },
  response: 'PresignedArtifact',
  success: [200],
  cache: false,
});

/**
 * `POST /runs` (simulation-lifecycle `run-create`). The project is in the body, not the path. The
 * server answers 202 for a new run and 200 for a replay of the same Idempotency-Key and body.
 */
export const runsCreate = defineEndpoint<ContractOf<'CreateRunRequest'>, ContractOf<'Run'>>({
  id: 'runs.create',
  method: 'POST',
  path: '/runs',
  request: 'CreateRunRequest',
  response: 'Run',
  success: [202, 200],
});
/** Existing read route `GET /scenarios/{scenarioId}/runs` (the shell's overview reads the same one). */
export const runsList = defineEndpoint<undefined, ContractOf<'RunPage'>>({
  id: 'runs.list',
  method: 'GET',
  path: `/scenarios/{scenarioId}/runs`,
  params: { scenarioId: ID_SCHEMAS.scn },
  response: 'RunPage',
  success: [200],
  cache: false,
});
export const editorEndpoints = {
  scenarios: { get: scenariosGet, list: scenariosList, create: scenariosCreate },
  versions: {
    get: versionsGet,
    artifact: versionsArtifact,
    create: versionsCreate,
    demandSwitch: versionsDemandSwitch,
  },
  fixtureBoundary: { get: fixtureBoundaryGet },
  areas: {
    get: areasGet,
    list: areasList,
    create: areasCreate,
    defaultDemand: areasDefaultDemand,
  },
  network: { artifact: networkArtifact, featureIndex: networkFeatureIndex },
  zoneSets: {
    create: zoneSetsCreate,
    list: zoneSetsList,
    get: zoneSetsGet,
    artifact: zoneSetsArtifact,
  },
  demandBuilds: { create: demandBuildsCreate, get: demandBuildsGet },
  demandRevisions: {
    get: demandRevisionsGet,
    list: demandRevisionsList,
    artifact: demandRevisionsArtifact,
  },
  planning: { create: planningCreate, get: planningGet },
  proposals: { approve: proposalsApprove, reject: proposalsReject },
  runs: { create: runsCreate, list: runsList },
} as const;
