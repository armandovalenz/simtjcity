// One run-label map per displayed view (Requirement 18). The detail view resolves each scenario
// once and shares the labels through context with the table, glance cards, charts, run cards,
// lineage, provenance and the Report_Panel. The list view resolves its runs progressively. IDs
// show first and are replaced as names arrive; a failed read keeps the ID.
import type { ComparisonResult } from '@simtj/contracts';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { useApiClient, useT } from '../../../shared';
import { createRunNameSource, type RunNameSource } from '../api/run-names';
import { buildRunLabels, unnamedRun, type RunLabel, type RunRef } from '../model/run-labels';

const RunLabelsContext = createContext<ReadonlyMap<string, RunLabel> | null>(null);

export function RunLabelsProvider(props: {
  readonly labels: ReadonlyMap<string, RunLabel>;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <RunLabelsContext.Provider value={props.labels}>{props.children}</RunLabelsContext.Provider>
  );
}

/** The label of a run; the runId fallback outside a provider or for an unknown run. */
export function useRunLabel(): (runId: string) => RunLabel {
  const labels = useContext(RunLabelsContext);
  return (runId) => labels?.get(runId) ?? unnamedRun(runId);
}

/** Resolves each ID once and adds its value as it arrives; never rejects, never blocks. */
function useResolved<T>(
  ids: readonly string[],
  resolve: (id: string) => Promise<T | null>,
): ReadonlyMap<string, T | null> {
  const [values, setValues] = useState<ReadonlyMap<string, T | null>>(() => new Map());
  const unique = [...new Set(ids)].sort();
  const key = unique.join('|');
  useEffect(() => {
    let live = true;
    for (const id of unique) {
      void resolve(id).then((value) => {
        if (!live) return;
        setValues((prev) => (prev.has(id) ? prev : new Map(prev).set(id, value)));
      });
    }
    return () => {
      live = false;
    };
    // `key` is the identity of the ID set; `resolve` is stable for one source.
  }, [key, resolve]);
  return values;
}

export function useScenarioNames(
  source: RunNameSource,
  scenarioIds: readonly string[],
): ReadonlyMap<string, string | null> {
  return useResolved(scenarioIds, source.scenarioName);
}

export function useRunRefs(
  source: RunNameSource,
  runIds: readonly string[],
): ReadonlyMap<string, RunRef | null> {
  return useResolved(runIds, source.runRef);
}

/** A name source that lives as long as the view, keyed by project. */
export function useRunNameSource(projectId: string, scope: string): RunNameSource {
  const api = useApiClient();
  // A new comparison gets a new cache, like the Lineage_Panel's version cache.
  return useMemo(() => createRunNameSource(api, projectId), [api, projectId, scope]);
}

/** The labels of every run of a displayed comparison, from its provenance. */
export function useComparisonRunLabels(result: ComparisonResult): ReadonlyMap<string, RunLabel> {
  const t = useT();
  const source = useRunNameSource(result.projectId, result.comparisonId);
  const names = useScenarioNames(
    source,
    result.provenance.map((p) => p.scenarioId),
  );
  return useMemo(() => buildRunLabels(result.provenance, names, t), [result, names, t]);
}
