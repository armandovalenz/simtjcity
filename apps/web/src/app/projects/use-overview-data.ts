// Loads the lists behind the project overview (study areas and scenarios; runs are in
// `../runs/use-project-runs.ts`). Counts are real: a list that has more pages than
// were fetched reports `more: true`, so the UI shows "N+" and never a rounded or invented total.
import type { ContractOf } from '@simtj/contracts';
import { useEffect, useState } from 'react';
import { overviewAreasList, overviewScenariosList } from '../../shared/api/overview-endpoints';
import { useApiClient } from '../../shared/api/use-api-client';

type StudyArea = ContractOf<'StudyArea'>;
type Scenario = ContractOf<'Scenario'>;

export type Loaded<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error' }
  | { readonly kind: 'ready'; readonly items: readonly T[]; readonly more: boolean };

export interface OverviewData {
  readonly areas: Loaded<StudyArea>;
  readonly scenarios: Loaded<Scenario>;
}

export const OVERVIEW_PAGE_LIMIT = 50;

const LOADING: OverviewData = {
  areas: { kind: 'loading' },
  scenarios: { kind: 'loading' },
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
    void client.send(overviewScenariosList, { params: { projectId }, query }).then((r) => {
      patch({
        scenarios: r.ok
          ? { kind: 'ready', items: r.data.items, more: r.data.nextCursor !== null }
          : { kind: 'error' },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [client, projectId]);
  return data;
}
