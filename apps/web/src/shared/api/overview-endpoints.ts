// Read-only list endpoints behind the project overview. The shell declares its own descriptors
// (it never imports a feature); shapes are `ContractOf<…>` from `@simtj/contracts`.
import { ID_SCHEMAS, type ContractOf } from '@simtj/contracts';
import { defineEndpoint } from './define-endpoint';

export const overviewAreasList = defineEndpoint<undefined, ContractOf<'StudyAreaPage'>>({
  id: 'overview.areas.list',
  method: 'GET',
  path: '/projects/{projectId}/areas',
  params: { projectId: ID_SCHEMAS.prj },
  response: 'StudyAreaPage',
  success: [200],
  cache: false,
});

export const overviewScenariosList = defineEndpoint<undefined, ContractOf<'ScenarioPage'>>({
  id: 'overview.scenarios.list',
  method: 'GET',
  path: '/projects/{projectId}/scenarios',
  params: { projectId: ID_SCHEMAS.prj },
  response: 'ScenarioPage',
  success: [200],
  cache: false,
});

export const overviewRunsList = defineEndpoint<undefined, ContractOf<'RunPage'>>({
  id: 'overview.runs.list',
  method: 'GET',
  path: '/scenarios/{scenarioId}/runs',
  params: { scenarioId: ID_SCHEMAS.scn },
  response: 'RunPage',
  success: [200],
  cache: false,
});
