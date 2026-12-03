// Places the Report_Panel in the bottom-right area of the displayed comparison (Requirement 17.1),
// in both the comparable and the "Not compared" state; the selected report opens in the modal
// Report_Viewer. Only a Role that may view or request evaluations sees it. The
// panel gets a deep-frozen copy of the result, so it cannot change what the table shows.
import type { ComparisonResult } from '@simtj/contracts';
import { Suspense, lazy, useMemo, type ReactElement } from 'react';
import { useCan, useLocale, useT } from '../../../shared';

const ReportPanel = lazy(() => import('../report-panel/ReportPanel'));

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export interface ReportPanelSlotProps {
  readonly projectId: string;
  readonly result: ComparisonResult;
  readonly tableVisible: boolean;
}

export function ReportPanelSlot({
  projectId,
  result,
  tableVisible,
}: ReportPanelSlotProps): ReactElement | null {
  const t = useT();
  const [locale] = useLocale();
  const canView = useCan('evaluation.view');
  const canRequest = useCan('evaluation.request');
  const frozen = useMemo(() => deepFreeze(structuredClone(result)), [result]);
  if (!canView && !canRequest) return null;
  return (
    <aside className="w-full min-w-0 lg:flex-1">
      <Suspense fallback={<p>{t('common.loading')}</p>}>
        <ReportPanel
          key={result.comparisonId}
          projectId={projectId}
          comparison={frozen}
          tableVisible={tableVisible}
          locale={locale}
        />
      </Suspense>
    </aside>
  );
}
