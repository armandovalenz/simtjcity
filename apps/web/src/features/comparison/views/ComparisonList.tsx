// Comparison_List (Requirements 13.7, 13.8, 16.21): newest first, one row per stored summary,
// "Demand comparison" next to "Compared", "Load more" with `nextToken`.
import type { ComparisonSummary } from '@simtj/contracts';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorMessage, formatDateTime, useApiClient, useLocale, useT } from '../../../shared';
import type { ClientError } from '../../../shared';
import { comparisonsList } from '../api/endpoints';
import { buildListRows } from '../model/list-model';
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
  return (
    <section aria-labelledby="comparison-list-heading">
      <h2 id="comparison-list-heading">{t('comparison.listHeading')}</h2>
      {error === null ? null : <ErrorMessage error={error} />}
      {!loaded ? <p role="status">{t('common.loading')}</p> : null}
      {loaded && error === null && rows.length === 0 ? <p>{t('comparison.list.empty')}</p> : null}
      {rows.length > 0 ? (
        <table>
          <caption>{t('comparison.list.caption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('comparison.list.colId')}</th>
              <th scope="col">{t('comparison.list.colCreated')}</th>
              <th scope="col">{t('comparison.list.colBaseline')}</th>
              <th scope="col">{t('comparison.list.colCandidates')}</th>
              <th scope="col">{t('comparison.list.colResult')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.comparisonId}>
                <th scope="row">
                  <Link to={row.href}>{row.comparisonId}</Link>
                </th>
                <td>{formatDateTime(locale, row.createdAt)}</td>
                <td>{row.baselineRunId}</td>
                <td>{row.candidateCount}</td>
                <td>
                  {row.comparable
                    ? t('comparison.list.compared')
                    : t('comparison.list.notCompared')}
                  {row.demand ? <span> {t('comparison.list.demand')}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next === null ? null : (
        <button
          type="button"
          onClick={() => {
            void fetchPage(next);
          }}
        >
          {t('common.loadMore')}
        </button>
      )}
    </section>
  );
}
