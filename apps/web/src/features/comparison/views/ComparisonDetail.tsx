// Comparison_Detail (Requirements 7.4, 8.3 to 8.6, 11.5, 16.16): the stored result, from router
// state or `GET /comparisons/{id}`. An incomparable result shows "Not compared" with one line per
// mismatch and renders no table, no delta and no per-run metric value.
import { parseContract, type ComparisonResult } from '@simtj/contracts';
import { useEffect, useMemo, type ReactElement } from 'react';
import { useLocation, useParams } from 'react-router';
import {
  Banner,
  ErrorMessage,
  Panel,
  announce,
  formatDateTime,
  useApiClient,
  useLocale,
  useT,
} from '../../../shared';
import { comparisonsGet } from '../api/endpoints';
import { loadedAnnouncement } from '../model/announce-message';
import { ComparisonHelperAdapter } from '../helper/helper-adapter';
import { buildMismatchLines } from '../model/not-compared';
import { buildNotices } from '../model/notices';
import { runSourceDetails } from '../model/source-details';
import { buildComparisonTable } from '../model/table-model';
import { ComparisonTable } from './ComparisonTable';
import { DemandTotalsTable } from './DemandTotalsTable';
import { ReportPanelSlot } from './ReportPanelSlot';
import { LineagePanel, type LineagePanelProps } from './LineagePanel';
import { SourceDisclosure } from './SourceDisclosure';
import { H2_CLASS, H3_CLASS, LIST_CLASS } from './styles';
import { useLoad } from './use-load';
import { useSimulatedLabel } from './use-simulated-label';

export interface ComparisonDetailProps {
  readonly projectId: string;
  /** Test seam for the lineage reader. */
  readonly lineageReader?: LineagePanelProps['reader'];
}

function stateResult(state: unknown, comparisonId: string | undefined): ComparisonResult | null {
  if (typeof state !== 'object' || state === null || !('result' in state)) return null;
  const parsed = parseContract('ComparisonResult', state.result);
  return parsed.ok && parsed.value.comparisonId === comparisonId ? parsed.value : null;
}

export function ComparisonDetail({
  projectId,
  lineageReader,
}: ComparisonDetailProps): ReactElement {
  useSimulatedLabel();
  const t = useT();
  const api = useApiClient();
  const { comparisonId } = useParams();
  const location = useLocation();
  const fromState = useMemo(
    () => stateResult(location.state, comparisonId),
    [location.state, comparisonId],
  );
  const fetched = useLoad(
    comparisonId ?? '',
    () => api.send(comparisonsGet, { params: { comparisonId: comparisonId ?? '' } }),
    fromState === null && comparisonId !== undefined,
  );
  const result: ComparisonResult | null =
    fromState ?? (fetched.status === 'ok' ? fetched.data : null);

  useEffect(() => {
    if (result !== null) announce(loadedAnnouncement(result, t));
    // One announcement per loaded comparison.
  }, [result?.comparisonId]);

  if (result === null) {
    if (fetched.status === 'error') return <ErrorMessage error={fetched.error} />;
    return <p role="status">{t('common.loading')}</p>;
  }
  return <Loaded result={result} projectId={projectId} lineageReader={lineageReader} />;
}

function Loaded(props: {
  readonly result: ComparisonResult;
  readonly projectId: string;
  readonly lineageReader: LineagePanelProps['reader'] | undefined;
}): ReactElement {
  const { result } = props;
  const t = useT();
  const [locale] = useLocale();
  const notices = buildNotices(result);
  const model = buildComparisonTable(result, t, locale);
  const headerNotices = notices.filter(
    (n) => n.kind === 'DEMAND_BANNER' || n.kind === 'SINGLE_SEED',
  );
  const candidateNotices = notices.filter(
    (n) => n.kind === 'UNROUTABLE' || n.kind === 'SAME_VERSION',
  );
  return (
    <article aria-labelledby="comparison-detail-heading" className="space-y-4">
      <ComparisonHelperAdapter projectId={props.projectId} result={result} />
      <h2 id="comparison-detail-heading" className={H2_CLASS}>
        {t('comparison.detailHeading', { comparisonId: result.comparisonId })}
      </h2>
      <p className="m-0 text-muted">
        {t('comparison.createdAt', { createdAt: formatDateTime(locale, result.createdAt) })}
      </p>
      <p className="m-0 border-l-4 border-simulated-fg bg-simulated-bg px-3 py-2 text-sm text-simulated-fg">
        {t('comparison.simulatedNote')}
      </p>
      {headerNotices.map((n) => (
        <Banner key={n.kind} role={null}>
          <p role="note" className="m-0">
            {t(n.key, n.params)}
          </p>
        </Banner>
      ))}
      <div className="flex flex-col items-start gap-4 lg:flex-row">
        <div className="min-w-0 w-full flex-1">
          {model === null ? (
            <Panel aria-labelledby="not-compared-heading" className="border-l-4 border-danger-text">
              <h3 id="not-compared-heading" className="mt-0">
                {t('comparison.notCompared')}
              </h3>
              <ul className={LIST_CLASS}>
                {buildMismatchLines(result, t).map((line, i) => (
                  <li key={`${line.runId}-${String(i)}`} className="flex flex-wrap gap-2">
                    <strong>{t('comparison.mismatchRun', { runId: line.runId })}</strong>
                    <span>{t(line.key, line.params)}</span>
                  </li>
                ))}
              </ul>
              {candidateNotices.map((n, i) => (
                <p key={`${n.kind}-${String(i)}`} role="note" className="mb-0 mt-3 text-muted">
                  {t(n.key, n.params)}
                </p>
              ))}
            </Panel>
          ) : (
            <ComparisonTable result={result} model={model} candidateNotices={candidateNotices} />
          )}
        </div>
        <ReportPanelSlot
          projectId={props.projectId}
          result={result}
          tableVisible={model !== null}
        />
      </div>
      <DemandTotalsTable result={result} />
      <Panel aria-labelledby="provenance-heading">
        <h3 id="provenance-heading" className={`${H3_CLASS} mt-0`}>
          {t('comparison.source.provenanceHeading')}
        </h3>
        <ul className={LIST_CLASS}>
          {result.provenance.map((p) => (
            <li key={p.runId} className="font-mono text-sm">
              {p.runId}
              <SourceDisclosure groups={[runSourceDetails(result, p.runId)]} />
            </li>
          ))}
        </ul>
      </Panel>
      <LineagePanel
        result={result}
        {...(props.lineageReader === undefined ? {} : { reader: props.lineageReader })}
      />
    </article>
  );
}
