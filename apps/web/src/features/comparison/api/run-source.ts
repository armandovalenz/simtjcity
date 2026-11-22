// The port the Run_Picker reads scenarios and runs through, and its production implementation on
// the two list routes: `GET /projects/{projectId}/scenarios` (services/api) and
// `GET /scenarios/{scenarioId}/runs` (services/simulation). Both answer `{ items, nextCursor }`
// pages that the Api_Client parses with the registered `ScenarioPage` and `RunPage` contracts.
import type { Run, Scenario } from '@simtj/contracts';
import type { ApiClient, ApiResult } from '../../../shared';
import { runsListByScenario, scenariosList } from './endpoints';

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface RunSource {
  listScenarios(cursor: string | null): Promise<ApiResult<Page<Scenario>>>;
  listRuns(
    scenarioId: Scenario['scenarioId'],
    cursor: string | null,
  ): Promise<ApiResult<Page<Run>>>;
}

const withCursor = (cursor: string | null): Record<string, string> =>
  cursor === null ? {} : { cursor };

/** The production source: every call goes through the Api_Client, which validates the page. */
export function createApiRunSource(api: ApiClient, projectId: string): RunSource {
  return {
    listScenarios: (cursor) =>
      api.send(scenariosList, { params: { projectId }, query: withCursor(cursor) }),
    listRuns: (scenarioId, cursor) =>
      api.send(runsListByScenario, { params: { scenarioId }, query: withCursor(cursor) }),
  };
}
