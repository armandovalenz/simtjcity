// The summaries of the SUCCEEDED requests of this comparison, newest first (Requirement 17.3). A list
// of buttons: the displayed one has `aria-pressed`.
import type { ReactElement } from 'react';
import { buttonClass, useLocale, useT } from '../../../shared';
import type { EvaluationReportSummary } from '@simtj/contracts';
import { buildSummaryRows } from './report-view';

export interface SummaryListProps {
  readonly summaries: readonly EvaluationReportSummary[];
  readonly displayedRequestId: string | null;
  readonly onSelect: (requestId: EvaluationReportSummary['requestId']) => void;
}

export function SummaryList({
  summaries,
  displayedRequestId,
  onSelect,
}: SummaryListProps): ReactElement | null {
  const t = useT();
  const [locale] = useLocale();
  if (summaries.length === 0) return null;
  const rows = buildSummaryRows(summaries, t, locale);
  return (
    <ul aria-label={t('evaluation.listHeading')} className="m-0 list-none space-y-1 p-0">
      {rows.map((row) => (
        <li key={row.requestId}>
          <button
            type="button"
            className={buttonClass(
              'secondary',
              'w-full justify-start text-left aria-pressed:border-primary aria-pressed:border-2 aria-pressed:font-semibold',
            )}
            aria-pressed={row.requestId === displayedRequestId}
            onClick={() => {
              onSelect(row.requestId);
            }}
          >
            {t('evaluation.summaryLabel', {
              goal: row.goalLabel,
              locale: row.localeLabel,
              createdAt: row.createdAt,
            })}
          </button>
        </li>
      ))}
    </ul>
  );
}
