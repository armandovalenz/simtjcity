// Comparison_List (Requirements 13.7, 13.8, 16.21, 18.9): newest first, one row per stored summary,
// "Demand comparison" next to "Compared", "Load more" with `nextToken`. The baseline and candidate
// columns show run IDs first and replace them with run labels as `GET /runs/{runId}` and the
// scenario read resolve; each run is read once, and a failed read keeps the ID.
import type { ComparisonSummary } from '@simtj/contracts';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import {
  Button,
  ErrorMessage,
  formatDateTime,
  useApiClient,
  useLocale,
  useT,
} from '../../../shared';
import type { ClientError } from '../../../shared';
import { comparisonsList } from '../api/endpoints';
import { buildListRows } from '../model/list-model';
import { buildRunLabels, unnamedRun, type RunRef } from '../model/run-labels';
import { useRunNameSource, useRunRefs, useScenarioNames } from './run-labels';
import {
  CAPTION_CLASS,
  LINK_CLASS,
  ROW_CLASS,
  ROW_HEADER_CLASS,
  TABLE_CLASS,
  TABLE_WRAP_CLASS,
  TEXT_CELL_CLASS,
  TH_CLASS,
} from './styles';
import { useSimulatedLabel } from './use-simulated-label';

export function ComparisonList({ projectId }: { readonly projectId: string }): ReactElement {
  useSimulatedLabel();
  const t = useT();
  const [locale] = useLocale();
  const api = useApiClient();
  const [items, setItems] = useState<readonly ComparisonSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);

  const fetchPage = useCallback(
    async (token: string | null): Promise<void> => {
      const result = await api.send(comparisonsList, {
        params: { projectId },
        ...(token === null ? {} : { query: { nextToken: token } }),
      });
      if (!result.ok) {
        setError(result.error);
        setLoaded(true);
        return;
      }
      setError(null);
      setItems((prev) => (token === null ? result.data.items : [...prev, ...result.data.items]));
      setNext(result.data.nextToken);
      setLoaded(true);
    },
    [api, projectId],
  );

  useEffect(() => {
    void fetchPage(null);
  }, [fetchPage]);

  const rows = buildListRows({ items: [...items], nextToken: null }, projectId);
  const source = useRunNameSource(projectId, projectId);
  // Only the runs a row shows: the baseline and the first candidate.
  const shownRunIds = rows.flatMap((row) => [
    row.baselineRunId,
    ...row.candidateRunIds.slice(0, 1),
  ]);
  const refs = useRunRefs(source, shownRunIds);
  const resolved = [...refs.values()].filter((r): r is RunRef => r !== null);
  const names = useScenarioNames(
    source,
    resolved.map((r) => r.scenarioId),
  );
  const labels = buildRunLabels(resolved, names, t);
  const labelOf = (runId: string): string => (labels.get(runId) ?? unnamedRun(runId)).label;
  return (
    <section aria-labelledby="comparison-list-heading" className="mt-8 space-y-3">
      <h2 id="comparison-list-heading" className="m-0">
        {t('comparison.listHeading')}
      </h2>
      {error === null ? null : <ErrorMessage error={error} />}
      {!loaded ? <p role="status">{t('common.loading')}</p> : null}
      {loaded && error === null && rows.length === 0 ? <p>{t('comparison.list.empty')}</p> : null}
      {rows.length > 0 ? (
        <div className={TABLE_WRAP_CLASS}>
          <table className={TABLE_CLASS}>
            <caption className={CAPTION_CLASS}>{t('comparison.list.caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className={TH_CLASS}>
                  {t('comparison.list.colId')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('comparison.list.colCreated')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('comparison.list.colBaseline')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('comparison.list.colCandidates')}
                </th>
                <th scope="col" className={TH_CLASS}>
                  {t('comparison.list.colResult')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.comparisonId} className={ROW_CLASS}>
                  <th scope="row" className={ROW_HEADER_CLASS}>
                    <Link to={row.href} className={`${LINK_CLASS} font-mono text-xs`}>
                      {row.comparisonId}
                    </Link>
                  </th>
                  <td className={TEXT_CELL_CLASS}>{formatDateTime(locale, row.createdAt)}</td>
                  <td className={TEXT_CELL_CLASS}>{labelOf(row.baselineRunId)}</td>
                  <td className={TEXT_CELL_CLASS}>
                    {row.candidateRunIds.length > 1
                      ? t('comparison.list.candidatesMore', {
                          first: labelOf(row.candidateRunIds[0] ?? ''),
                          n: String(row.candidateRunIds.slice(1).length),
                        })
                      : labelOf(row.candidateRunIds[0] ?? '')}
                  </td>
                  <td className={TEXT_CELL_CLASS}>
                    {row.comparable
                      ? t('comparison.list.compared')
                      : t('comparison.list.notCompared')}
                    {row.demand ? <span> {t('comparison.list.demand')}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {next === null ? null : (
        <Button
          icon="chevron-down"
          onClick={() => {
            void fetchPage(next);
          }}
        >
          {t('common.loadMore')}
        </Button>
      )}
    </section>
  );
}
