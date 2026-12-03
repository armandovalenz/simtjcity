// Comparison_List rows (Requirements 13.7, 13.8, 16.21). Pure: one row per stored summary.
import type { ComparisonListResponse } from '@simtj/contracts';

export interface ListRow {
  readonly comparisonId: string;
  readonly createdAt: string;
  readonly baselineRunId: string;
  readonly candidateRunIds: readonly string[];
  readonly candidateCount: number;
  readonly comparable: boolean;
  readonly demand: boolean;
  readonly href: string;
}

export function buildListRows(page: ComparisonListResponse, projectId: string): ListRow[] {
  return page.items.map((item) => ({
    comparisonId: item.comparisonId,
    createdAt: item.createdAt,
    baselineRunId: item.baselineRunId,
    candidateRunIds: [...item.comparisonRunIds],
    candidateCount: item.comparisonRunIds.length,
    comparable: item.comparable,
    demand: item.comparisonKind === 'DEMAND',
    href: `/projects/${encodeURIComponent(projectId)}/comparisons/${encodeURIComponent(item.comparisonId)}`,
  }));
}
