// Pure part of the comparison feature's Spín adapter (spin-agent-delegation, 4.2): what the user is
// looking at when a comparison is open, and where an evaluation result opens. IDs come from the
// stored `ComparisonResult` and nothing is composed or guessed.
import type { ComparisonResult } from '@simtj/contracts';

export interface ComparisonHelperContext {
  readonly scenarioId: string;
  readonly scenarioVersionId: string;
  readonly runId: string;
  readonly networkRevisionId: string;
}

/**
 * The context to register: the first candidate run of the comparison, with its scenario, version and
 * network revision. The chat request carries one run, so the candidate is the run in question and
 * the evaluation delegation reads the baseline and the others from the comparison itself. `null`
 * when the result has no candidate entry (an incomparable result may not).
 */
export function deriveComparisonHelperContext(
  result: ComparisonResult,
): ComparisonHelperContext | null {
  const entry =
    result.provenance.find(
      (p) => p.role === 'CANDIDATE' && p.runId === result.comparisonRunIds[0],
    ) ?? result.provenance.find((p) => p.role === 'CANDIDATE');
  if (entry === undefined) return null;
  return {
    scenarioId: entry.scenarioId,
    scenarioVersionId: entry.scenarioVersionId,
    runId: entry.runId,
    networkRevisionId: entry.networkRevisionId,
  };
}

/** The in-app path of a comparison. Both ids are validated contract ids: no user text goes in. */
export function comparisonPath(projectId: string, comparisonId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/comparisons/${encodeURIComponent(comparisonId)}`;
}
