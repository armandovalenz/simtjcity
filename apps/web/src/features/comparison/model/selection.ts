// Run selection (Requirements 9.1, 9.2). Pure reducer: only SUCCEEDED runs are selectable, the
// baseline is never a candidate and at most MAX_COMPARISON_RUNS candidates are held.
import { MAX_COMPARISON_RUNS, type Run } from '@simtj/contracts';

type RunId = Run['runId'];
type ScenarioId = Run['scenarioId'];

export interface Selection {
  readonly scenarioId: ScenarioId | null;
  readonly baselineRunId: RunId | null;
  readonly candidateRunIds: readonly RunId[];
  /** SUCCEEDED runs seen so far for the chosen scenario; only these can be selected. */
  readonly eligible: readonly RunId[];
}

export type SelectionAction =
  | { readonly type: 'scenario'; readonly scenarioId: ScenarioId }
  | { readonly type: 'baseline'; readonly runId: RunId }
  | { readonly type: 'toggleCandidate'; readonly runId: RunId }
  | { readonly type: 'runsLoaded'; readonly runs: readonly Run[] };

export const EMPTY_SELECTION: Selection = Object.freeze({
  scenarioId: null,
  baselineRunId: null,
  candidateRunIds: Object.freeze([]),
  eligible: Object.freeze([]),
});

const FIRST_VERSION = 'v000001';

/** Newest SUCCEEDED run of `v000001` (A-05), ties broken by the larger run ID; else `null`. */
export function defaultBaseline(runs: readonly Run[]): RunId | null {
  let best: Run | null = null;
  for (const run of runs) {
    if (run.status !== 'SUCCEEDED' || run.scenarioVersionId !== FIRST_VERSION) continue;
    if (best === null) {
      best = run;
      continue;
    }
    const a = Date.parse(run.createdAt);
    const b = Date.parse(best.createdAt);
    if (a > b || (a === b && run.runId > best.runId)) best = run;
  }
  return best === null ? null : best.runId;
}

export function canSubmit(s: Selection): boolean {
  return (
    s.baselineRunId !== null &&
    s.candidateRunIds.length >= 1 &&
    s.candidateRunIds.length <= MAX_COMPARISON_RUNS
  );
}

export function selectionReducer(s: Selection, a: SelectionAction): Selection {
  switch (a.type) {
    case 'scenario':
      return { ...EMPTY_SELECTION, scenarioId: a.scenarioId };
    case 'runsLoaded': {
      const eligible = new Set(s.eligible);
      for (const run of a.runs) {
        if (run.status === 'SUCCEEDED') eligible.add(run.runId);
        else eligible.delete(run.runId);
      }
      const keep = (id: RunId): boolean => eligible.has(id);
      let baselineRunId =
        s.baselineRunId !== null && keep(s.baselineRunId) ? s.baselineRunId : null;
      if (baselineRunId === null) {
        const fallback = defaultBaseline(a.runs);
        baselineRunId = fallback !== null && keep(fallback) ? fallback : null;
      }
      const candidateRunIds = s.candidateRunIds.filter((id) => keep(id) && id !== baselineRunId);
      return { ...s, eligible: [...eligible], baselineRunId, candidateRunIds };
    }
    case 'baseline': {
      if (!s.eligible.includes(a.runId)) return s;
      return {
        ...s,
        baselineRunId: a.runId,
        candidateRunIds: s.candidateRunIds.filter((id) => id !== a.runId),
      };
    }
    case 'toggleCandidate': {
      if (!s.eligible.includes(a.runId) || a.runId === s.baselineRunId) return s;
      if (s.candidateRunIds.includes(a.runId)) {
        return { ...s, candidateRunIds: s.candidateRunIds.filter((id) => id !== a.runId) };
      }
      if (s.candidateRunIds.length >= MAX_COMPARISON_RUNS) return s;
      return { ...s, candidateRunIds: [...s.candidateRunIds, a.runId] };
    }
  }
}
