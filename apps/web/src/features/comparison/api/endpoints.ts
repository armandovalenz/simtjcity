// Endpoints the comparison Feature_Module owns (shell `defineEndpoint`, no shared-file PR). Only
// GET and POST (Requirement 14.4). Request and response contracts come from `@simtj/contracts`.
//
// BLOCKED (reported, not faked): `GET /projects/{projectId}/scenarios` and
// `GET /scenarios/{scenarioId}/runs` return `{ items, nextCursor }` pages built with
// `pageResponseSchema(...)`, and the Api_Client accepts only a registered contract name. Neither
// page has one (G-08). `RunPicker` therefore takes a `RunSource` port; see `run-source.ts`.
import { ID_SCHEMAS, VersionIdSchema, type ContractOf } from '@simtj/contracts';
import { defineEndpoint } from '../../../shared/api/define-endpoint';

type CreateComparisonRequest = ContractOf<'CreateComparisonRequest'>;
type ComparisonResult = ContractOf<'ComparisonResult'>;
type ComparisonListResponse = ContractOf<'ComparisonListResponse'>;
type ScenarioVersion = ContractOf<'ScenarioVersion'>;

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
