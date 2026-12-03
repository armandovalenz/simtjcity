// Comparison_Detail (Requirements 7.4, 8.3 to 8.6, 11.5, 16.16, 17.1, 18): the stored result, from
// router state or `GET /comparisons/{id}`. An incomparable result shows "Not compared" with one line
// per mismatch and renders no glance card, chart, table, delta or per-run metric value.
//
// Layout: the title from the run labels with the comparison ID and creation time under it; the
// notices; the run cards; at a glance; the two charts; the full-width table; and a bottom row with
// provenance, demand totals and lineage on the left and the Report_Panel on the right (lg and up).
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
import { buildGlance } from '../model/glance';
import { buildMismatchLines } from '../model/not-compared';
import { buildNotices } from '../model/notices';
import { runSourceDetails } from '../model/source-details';
import { buildComparisonTable } from '../model/table-model';
import { buildPercentChart, buildValuesChart } from './charts/chart-model';
import { PercentChart } from './charts/PercentChart';
import { ValuesChart } from './charts/ValuesChart';
import { ComparisonTable } from './ComparisonTable';
import { DemandTotalsTable } from './DemandTotalsTable';
import { GlanceSection } from './GlanceSection';
import { ReportPanelSlot } from './ReportPanelSlot';
import { LineagePanel, type LineagePanelProps } from './LineagePanel';
import { RunCards } from './RunCards';
import { RunLabelsProvider, useComparisonRunLabels, useRunLabel } from './run-labels';
import { SourceDisclosure } from './SourceDisclosure';
import { H3_CLASS, LIST_CLASS } from './styles';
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
  return <Labelled result={result} projectId={projectId} lineageReader={lineageReader} />;
}

type LoadedProps = {
  readonly result: ComparisonResult;
  readonly projectId: string;
  readonly lineageReader: LineagePanelProps['reader'] | undefined;
};

/** Resolves the run labels once and shares them with every part of the view (18.2). */
function Labelled(props: LoadedProps): ReactElement {
  const labels = useComparisonRunLabels(props.result);
  return (
    <RunLabelsProvider labels={labels}>
      <Loaded {...props} />
    </RunLabelsProvider>
  );
}

function Loaded(props: LoadedProps): ReactElement {
  const { result } = props;
  const t = useT();
  const [locale] = useLocale();
  const labelOf = useRunLabel();
  const label = (runId: string): string => labelOf(runId).label;
  const notices = buildNotices(result);
  const model = buildComparisonTable(result, t, locale);
  const glance = buildGlance(result, t, locale);
  const percentChart = buildPercentChart(result, t, locale, label);
  const valuesChart = buildValuesChart(result, t, locale, label);
  const headerNotices = notices.filter(
    (n) => n.kind === 'DEMAND_BANNER' || n.kind === 'SINGLE_SEED',
  );
  const candidateNotices = notices.filter(
    (n) => n.kind === 'UNROUTABLE' || n.kind === 'SAME_VERSION',
  );
  const [firstCandidate] = result.comparisonRunIds;
  const title =
    result.comparisonRunIds.length > 1
      ? t('comparison.detailTitleMany', {
          baseline: label(result.baselineRunId),
          n: String(result.comparisonRunIds.length),
        })
      : t('comparison.detailTitle', {
          baseline: label(result.baselineRunId),
          candidate: label(firstCandidate ?? ''),
        });
  return (
    <article aria-labelledby="comparison-detail-heading" className="space-y-6">
      <ComparisonHelperAdapter projectId={props.projectId} result={result} />
      <header className="space-y-2">
        <h2 id="comparison-detail-heading" className="m-0 break-words">
          {title}
        </h2>
        <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted">
          <span>{t('comparison.detailHeading', { comparisonId: result.comparisonId })}</span>
          <span>
            {t('comparison.createdAt', { createdAt: formatDateTime(locale, result.createdAt) })}
          </span>
        </p>
        <p className="m-0 border-l-4 border-simulated-fg bg-simulated-bg px-3 py-1 text-xs text-simulated-fg">
          {t('comparison.simulatedNote')}
        </p>
        {headerNotices.map((n) => (
          <Banner key={n.kind} role={null}>
            <p role="note" className="m-0">
              {t(n.key, n.params)}
            </p>
          </Banner>
        ))}
      </header>
      <RunCards result={result} />
      {model === null ? (
        <Panel aria-labelledby="not-compared-heading" className="border-l-4 border-danger-text">
          <h3 id="not-compared-heading" className="mt-0">
            {t('comparison.notCompared')}
          </h3>
          <ul className={LIST_CLASS}>
            {buildMismatchLines(result, t).map((line, i) => (
              <li key={`${line.runId}-${String(i)}`} className="flex flex-wrap gap-2">
                <strong>{t('comparison.mismatchRun', { runId: label(line.runId) })}</strong>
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
        <>
          {glance === null ? null : <GlanceSection groups={glance} />}
          {percentChart === null ? null : <PercentChart model={percentChart} />}
          {valuesChart === null ? null : <ValuesChart panels={valuesChart} />}
          <ComparisonTable result={result} model={model} candidateNotices={candidateNotices} />
        </>
      )}
      <div className="flex flex-col items-start gap-4 lg:flex-row">
        <div className="w-full min-w-0 space-y-4 lg:flex-1">
          <Panel aria-labelledby="provenance-heading">
            <h3 id="provenance-heading" className={`${H3_CLASS} mt-0`}>
              {t('comparison.source.provenanceHeading')}
            </h3>
            <ul className={LIST_CLASS}>
              {result.provenance.map((p) => {
                const run = labelOf(p.runId);
                return (
                  <li key={p.runId} className="text-sm">
                    {run.named ? (
                      <>
                        <span className="block font-medium">{run.label}</span>
                        <span className="block font-mono text-xs text-muted">{p.runId}</span>
                      </>
                    ) : (
                      <span className="block font-mono">{p.runId}</span>
                    )}
                    <SourceDisclosure groups={[runSourceDetails(result, p.runId)]} />
                  </li>
                );
              })}
            </ul>
          </Panel>
          <DemandTotalsTable result={result} />
          <LineagePanel
            result={result}
            {...(props.lineageReader === undefined ? {} : { reader: props.lineageReader })}
          />
        </div>
        <ReportPanelSlot
          projectId={props.projectId}
          result={result}
          tableVisible={model !== null}
        />
      </div>
    </article>
  );
}
