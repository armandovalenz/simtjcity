// The port the Run_Picker reads scenarios and runs through. BLOCKED, not faked: the two list
// routes return pages with no registered contract name (G-08), so the Api_Client cannot parse them
// and no production source exists yet. `ComparisonRoutes` receives `null` in production, and the
// picker then says run selection is unavailable instead of inventing data.
import type { Run, Scenario } from '@simtj/contracts';
import type { ApiResult } from '../../../shared';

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
