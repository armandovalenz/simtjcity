// Loads the lists behind the project overview. Counts are real: a list that has more pages than
// were fetched reports `more: true`, so the UI shows "N+" and never a rounded or invented total.
import type { ContractOf } from '@simtj/contracts';
import { useEffect, useState } from 'react';
import {
  overviewAreasList,
  overviewRunsList,
  overviewScenariosList,
} from '../../shared/api/overview-endpoints';
import { useApiClient } from '../../shared/api/use-api-client';

type StudyArea = ContractOf<'StudyArea'>;
type Scenario = ContractOf<'Scenario'>;
type Run = ContractOf<'Run'>;

export type Loaded<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error' }
  | { readonly kind: 'ready'; readonly items: readonly T[]; readonly more: boolean };

export interface OverviewData {
  readonly areas: Loaded<StudyArea>;
  readonly scenarios: Loaded<Scenario>;
  readonly runs: Loaded<Run>;
}

export const OVERVIEW_PAGE_LIMIT = 50;
/** Runs are listed per scenario, so only the first scenarios are read. Beyond it `more` is true. */
export const OVERVIEW_RUN_SCENARIO_CAP = 5;
export const OVERVIEW_RUNS_PER_SCENARIO = 5;

const LOADING: OverviewData = {
  areas: { kind: 'loading' },
  scenarios: { kind: 'loading' },
  runs: { kind: 'loading' },
};

export function useOverviewData(projectId: string): OverviewData {
  const client = useApiClient();
  const [data, setData] = useState<OverviewData>(LOADING);
  useEffect(() => {
    let cancelled = false;
    setData(LOADING);
    const patch = (next: Partial<OverviewData>): void => {
      if (!cancelled) setData((current) => ({ ...current, ...next }));
    };
    const query = { limit: OVERVIEW_PAGE_LIMIT };
    void client.send(overviewAreasList, { params: { projectId }, query }).then((r) => {
      patch({
        areas: r.ok
          ? { kind: 'ready', items: r.data.items, more: r.data.nextCursor !== null }
          : { kind: 'error' },
      });
    });
    void client.send(overviewScenariosList, { params: { projectId }, query }).then(async (r) => {
      if (!r.ok) {
        patch({ scenarios: { kind: 'error' }, runs: { kind: 'error' } });
        return;
      }
      const scenarios = r.data.items;
      patch({
        scenarios: { kind: 'ready', items: scenarios, more: r.data.nextCursor !== null },
      });
      const read = scenarios.slice(0, OVERVIEW_RUN_SCENARIO_CAP);
      const pages = await Promise.all(
        read.map((s) =>
          client.send(overviewRunsList, {
            params: { scenarioId: s.scenarioId },
            query: { limit: OVERVIEW_RUNS_PER_SCENARIO },
          }),
        ),
      );
      if (pages.some((p) => !p.ok)) {
        patch({ runs: { kind: 'error' } });
        return;
      }
      const items: Run[] = [];
      let more = r.data.nextCursor !== null || scenarios.length > read.length;
      for (const p of pages) {
        if (!p.ok) continue;
        items.push(...p.data.items);
        if (p.data.nextCursor !== null) more = true;
      }
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      patch({ runs: { kind: 'ready', items, more } });
    });
    return () => {
      cancelled = true;
    };
  }, [client, projectId]);
  return data;
}
