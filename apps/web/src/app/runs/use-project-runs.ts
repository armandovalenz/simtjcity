// Loads the project's runs (see `project-runs-model.ts`) and keeps in-progress runs fresh: every
// POLL_INTERVAL_MS it re-reads only the scenarios that hold an in-progress run, and it stops when
// none is left or the tab is hidden. The Run record carries no progress percent, so none is shown.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { overviewRunsList, overviewScenariosList } from '../../shared/api/overview-endpoints';
import type { ClientError } from '../../shared/api/types';
import { useApiClient } from '../../shared/api/use-api-client';
import {
  INITIAL_CURSOR,
  POLL_INTERVAL_MS,
  hasMore,
  loadBatch,
  mergeRuns,
  refreshScenarios,
  scenariosToPoll,
  type LoadCursor,
  type Run,
  type RunsLoaders,
  type Scenario,
} from './project-runs-model';

export type ProjectRunsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: ClientError }
  | {
      readonly kind: 'ready';
      readonly runs: readonly Run[];
      readonly scenarios: readonly Scenario[];
      readonly more: boolean;
      readonly loadingMore: boolean;
      /** The last "Load more" failed; the runs above are unchanged. */
      readonly error: ClientError | null;
    };

export interface ProjectRuns {
  readonly state: ProjectRunsState;
  readonly loadMore: () => void;
  readonly reload: () => void;
}

interface Internal {
  runs: readonly Run[];
  scenarios: readonly Scenario[];
  cursor: LoadCursor;
}

export function useProjectRuns(projectId: string): ProjectRuns {
  const client = useApiClient();
  const loaders = useMemo<RunsLoaders>(
    () => ({
      listScenarios: (cursor, limit) =>
        client.send(overviewScenariosList, {
          params: { projectId },
          query: { limit, ...(cursor === null ? {} : { cursor }) },
        }),
      listRuns: (scenarioId, cursor, limit) =>
        client.send(overviewRunsList, {
          params: { scenarioId },
          query: { limit, ...(cursor === null ? {} : { cursor }) },
        }),
    }),
    [client, projectId],
  );
  const [state, setState] = useState<ProjectRunsState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [hidden, setHidden] = useState(
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const data = useRef<Internal>({ runs: [], scenarios: [], cursor: INITIAL_CURSOR });
  const generation = useRef(0);
  const busy = useRef(false);

  const publish = useCallback((loadingMore: boolean, error: ClientError | null): void => {
    const d = data.current;
    setState({
      kind: 'ready',
      runs: d.runs,
      scenarios: d.scenarios,
      more: hasMore(d.cursor),
      loadingMore,
      error,
    });
  }, []);

  const loadNext = useCallback(
    async (first: boolean): Promise<void> => {
      const mine = generation.current;
      busy.current = true;
      if (!first) publish(true, null);
      const result = await loadBatch(loaders, data.current.cursor);
      busy.current = false;
      if (mine !== generation.current) return;
      if (!result.ok) {
        if (first) setState({ kind: 'error', error: result.error });
        else publish(false, result.error);
        return;
      }
      const known = new Map(data.current.scenarios.map((s) => [s.scenarioId, s]));
      for (const s of result.data.scenarios) known.set(s.scenarioId, s);
      data.current = {
        runs: mergeRuns(data.current.runs, result.data.runs),
        scenarios: [...known.values()],
        cursor: result.data.cursor,
      };
      publish(false, null);
    },
    [loaders, publish],
  );

  useEffect(() => {
    generation.current += 1;
    data.current = { runs: [], scenarios: [], cursor: INITIAL_CURSOR };
    busy.current = false;
    setState({ kind: 'loading' });
    void loadNext(true);
    return () => {
      generation.current += 1;
    };
  }, [loadNext, attempt]);

  useEffect(() => {
    const onChange = (): void => {
      setHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onChange);
    return () => {
      document.removeEventListener('visibilitychange', onChange);
    };
  }, []);

  const polling = state.kind === 'ready' && !hidden && scenariosToPoll(state.runs).length > 0;
  useEffect(() => {
    if (!polling) return;
    const mine = generation.current;
    const timer = setInterval(() => {
      if (busy.current) return;
      const ids = scenariosToPoll(data.current.runs);
      if (ids.length === 0) return;
      void refreshScenarios(loaders, ids).then((fresh) => {
        if (fresh === null || mine !== generation.current) return;
        data.current = { ...data.current, runs: mergeRuns(data.current.runs, fresh) };
        publish(false, null);
      });
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [polling, loaders, publish]);

  const loadMore = useCallback((): void => {
    if (busy.current || !hasMore(data.current.cursor)) return;
    void loadNext(false);
  }, [loadNext]);
  const reload = useCallback((): void => {
    setAttempt((n) => n + 1);
  }, []);
  return { state, loadMore, reload };
}
