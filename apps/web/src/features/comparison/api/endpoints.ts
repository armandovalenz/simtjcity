// Endpoints the comparison Feature_Module owns (shell `defineEndpoint`, no shared-file PR). Only
// GET and POST (Requirement 14.4). Request and response contracts come from `@simtj/contracts`.
//
// `GET /projects/{projectId}/scenarios` (services/api) and `GET /scenarios/{scenarioId}/runs`
// (services/simulation) both answer `{ items, nextCursor }` pages; the contracts register them as
// `ScenarioPage` and `RunPage` (G-08, DC-33), so the Api_Client parses them. `run-source.ts` builds
// the production `RunSource` on these two endpoints.
//
// `scenarios.get` and `runs.get` give the human-readable run names (`run-names.ts`). The playback
// feature declares the same routes; a feature never imports a sibling, so they are declared here.
import { ID_SCHEMAS, VersionIdSchema, type ContractOf } from '@simtj/contracts';
import { defineEndpoint } from '../../../shared/api/define-endpoint';

type CreateComparisonRequest = ContractOf<'CreateComparisonRequest'>;
type ComparisonResult = ContractOf<'ComparisonResult'>;
type ComparisonListResponse = ContractOf<'ComparisonListResponse'>;
type ScenarioVersion = ContractOf<'ScenarioVersion'>;
type ScenarioPage = ContractOf<'ScenarioPage'>;
type RunPage = ContractOf<'RunPage'>;
type Scenario = ContractOf<'Scenario'>;
type Run = ContractOf<'Run'>;

/** `POST /comparisons`: 201 for a new comparison, 200 for a repeat of the same Input_Set. */
export const comparisonsCreate = defineEndpoint<CreateComparisonRequest, ComparisonResult>({
  id: 'comparisons.create',
  method: 'POST',
  path: '/comparisons',
  request: 'CreateComparisonRequest',
  response: 'ComparisonResult',
  success: [201, 200],
});

/** `GET /comparisons/{comparisonId}`: a stored result, returned only when it is intact. */
export const comparisonsGet = defineEndpoint<undefined, ComparisonResult>({
  id: 'comparisons.get',
  method: 'GET',
  path: '/comparisons/{comparisonId}',
  params: { comparisonId: ID_SCHEMAS.cmp },
  response: 'ComparisonResult',
  success: [200],
});

/** `GET /projects/{projectId}/comparisons?nextToken=`: newest first, summaries only. */
export const comparisonsList = defineEndpoint<undefined, ComparisonListResponse>({
  id: 'comparisons.list',
  method: 'GET',
  path: '/projects/{projectId}/comparisons',
  params: { projectId: ID_SCHEMAS.prj },
  response: 'ComparisonListResponse',
  success: [200],
});

/** `GET /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}`, for the lineage. */
export const versionsGet = defineEndpoint<undefined, ScenarioVersion>({
  id: 'versions.get',
  method: 'GET',
  path: '/projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}',
  params: {
    projectId: ID_SCHEMAS.prj,
    scenarioId: ID_SCHEMAS.scn,
    versionId: VersionIdSchema,
  },
  response: 'ScenarioVersion',
  success: [200],
});

/** `GET /projects/{projectId}/scenarios?limit&cursor`: a page of scenarios, `nextCursor` or null. */
export const scenariosList = defineEndpoint<undefined, ScenarioPage>({
  id: 'scenarios.list',
  method: 'GET',
  path: '/projects/{projectId}/scenarios',
  params: { projectId: ID_SCHEMAS.prj },
  response: 'ScenarioPage',
  success: [200],
});

/** `GET /scenarios/{scenarioId}/runs?limit&cursor`: a page of runs, newest first. */
export const runsListByScenario = defineEndpoint<undefined, RunPage>({
  id: 'runs.listByScenario',
  method: 'GET',
  path: '/scenarios/{scenarioId}/runs',
  params: { scenarioId: ID_SCHEMAS.scn },
  response: 'RunPage',
  success: [200],
});

/** `GET /projects/{projectId}/scenarios/{scenarioId}`: the scenario `name` of a run label. */
export const scenariosGet = defineEndpoint<undefined, Scenario>({
  id: 'scenarios.get',
  method: 'GET',
  path: '/projects/{projectId}/scenarios/{scenarioId}',
  params: { projectId: ID_SCHEMAS.prj, scenarioId: ID_SCHEMAS.scn },
  response: 'Scenario',
  success: [200],
});

/** `GET /runs/{runId}`: the `scenarioId` and `scenarioVersionId` of a listed run. */
export const runsGet = defineEndpoint<undefined, Run>({
  id: 'runs.get',
  method: 'GET',
  path: '/runs/{runId}',
  params: { runId: ID_SCHEMAS.run },
  response: 'Run',
  success: [200],
});
