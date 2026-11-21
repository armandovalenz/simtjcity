// Read-only endpoints behind the live run page. The shell declares its own descriptors (it never
// imports a feature); shapes are `ContractOf<…>` from `@simtj/contracts`.
import { ID_SCHEMAS, type ContractOf } from '@simtj/contracts';
import { defineEndpoint } from './define-endpoint';

/** `GET /runs/{runId}`: carries `scenarioId`, `networkRevisionId` and `status`. */
export const liveRunGet = defineEndpoint<undefined, ContractOf<'Run'>>({
  id: 'live.runs.get',
  method: 'GET',
  path: '/runs/{runId}',
  params: { runId: ID_SCHEMAS.run },
  response: 'Run',
  success: [200],
  cache: false,
});

/** A run has no `areaId`; its scenario does. */
export const liveScenarioGet = defineEndpoint<undefined, ContractOf<'Scenario'>>({
  id: 'live.scenarios.get',
  method: 'GET',
  path: '/projects/{projectId}/scenarios/{scenarioId}',
  params: { projectId: ID_SCHEMAS.prj, scenarioId: ID_SCHEMAS.scn },
  response: 'Scenario',
  success: [200],
  cache: false,
});
