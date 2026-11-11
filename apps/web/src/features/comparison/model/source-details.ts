// "Where did this number come from?" (Requirement 7.3). Pure: provenance IDs and keys of the runs
// a cell comes from, plus the stored unrounded number. Nothing is computed.
import type { ComparisonResult } from '@simtj/contracts';
import type { MessageKey } from '../../../shared/i18n/i18n';

export interface SourceDetailModel {
  readonly labelKey: MessageKey;
  readonly value: string;
}

export function runSourceDetails(r: ComparisonResult, runId: string): SourceDetailModel[] {
  const p = r.provenance.find((e) => e.runId === runId);
  if (p === undefined) return [{ labelKey: 'comparison.source.runId', value: runId }];
  return [
    { labelKey: 'comparison.source.runId', value: p.runId },
    { labelKey: 'comparison.source.scenarioVersionId', value: p.scenarioVersionId },
    { labelKey: 'comparison.source.resultManifestS3Key', value: p.resultManifestS3Key },
    { labelKey: 'comparison.source.metricsChecksum', value: p.metricsChecksum },
  ];
}

export function cellSourceGroups(
  r: ComparisonResult,
  sourceRunIds: readonly string[],
  unrounded: number | undefined,
): SourceDetailModel[][] {
  const groups = sourceRunIds.map((id) => runSourceDetails(r, id));
  if (unrounded !== undefined) {
    groups.push([{ labelKey: 'comparison.source.unrounded', value: String(unrounded) }]);
  }
  return groups;
}
