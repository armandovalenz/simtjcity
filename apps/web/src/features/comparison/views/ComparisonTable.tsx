// Comparison_Table (Requirements 4.4, 7.3, 9.3, 9.6, 9.7, 11.1 to 11.3, 11.7, 16.17). An HTML
// table with a caption, column and row headers and a Source control on every numeric cell. It has
// no sort, filter, collapse or hide control, and one cell class for every outcome.
import type { ComparisonResult } from '@simtj/contracts';
import { useId, type ReactElement } from 'react';
import { useLocale, useT } from '../../../shared';
import { differenceSentence } from '../model/sentence';
import { cellSourceGroups } from '../model/source-details';
import type { Notice } from '../model/notices';
import type { TableModel } from '../model/table-model';
import { SourceDisclosure } from './SourceDisclosure';
import {
  CAPTION_CLASS,
  CELL_CLASS,
  ROW_CLASS,
  ROW_HEADER_CLASS,
  TABLE_CLASS,
  TABLE_WRAP_CLASS,
  TH_CLASS,
  TH_NUM_CLASS,
} from './styles';

export interface ComparisonTableProps {
  readonly result: ComparisonResult;
  readonly model: TableModel;
  /** Notices that sit inside a candidate's header group (UNROUTABLE, SAME_VERSION). */
  readonly candidateNotices: readonly Notice[];
}

export function ComparisonTable({
  result,
  model,
  candidateNotices,
}: ComparisonTableProps): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const idBase = useId();
  return (
    <div className={TABLE_WRAP_CLASS}>
      <table className={TABLE_CLASS}>
        <caption className={CAPTION_CLASS}>{t(model.captionKey, model.captionParams)}</caption>
        <thead>
          <tr>
            <th scope="col" rowSpan={2} className={TH_CLASS}>
              {t('comparison.table.metric')}
            </th>
            <th
              scope="col"
              id={`run-${model.baselineRunId}`}
              tabIndex={-1}
              className={TH_NUM_CLASS}
            >
              {t('comparison.table.baseline', { runId: model.baselineRunId })}
            </th>
            {model.columns.map((c) => (
              <th
                key={c.candidateRunId}
                scope="colgroup"
                colSpan={4}
                className={`${TH_CLASS} border-l border-line-strong`}
                id={`run-${c.candidateRunId}`}
                tabIndex={-1}
              >
                {t('comparison.table.candidate', { runId: c.candidateRunId })}
                {candidateNotices
                  .filter((n) => n.runId === c.candidateRunId)
                  .map((n, i) => (
                    <p
                      key={`${n.kind}-${String(i)}`}
                      className="mb-0 mt-1 text-xs font-normal text-muted"
                    >
                      {t(n.key, n.params)}
                    </p>
                  ))}
              </th>
            ))}
          </tr>
          <tr>
            <th scope="col" className={TH_NUM_CLASS}>
              {t('comparison.table.value')}
            </th>
            {model.columns.map((c) =>
              c.headers.map((h) => (
                <th key={`${c.candidateRunId}-${h}`} scope="col" className={TH_NUM_CLASS}>
                  {t(`comparison.table.${h}`)}
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row) => (
            <tr key={row.metric} className={ROW_CLASS}>
              <th scope="row" className={ROW_HEADER_CLASS}>
                {row.header}
              </th>
              <td className={CELL_CLASS}>
                {row.baseline.text}
                <SourceDisclosure
                  groups={cellSourceGroups(
                    result,
                    row.baseline.sourceRunIds,
                    row.baseline.unrounded,
                  )}
                />
              </td>
              {row.perCandidate.map((cand) => {
                const sentence = differenceSentence(cand.entry, t, locale);
                const sentenceId = `${idBase}-${row.metric}-${cand.candidateRunId}`;
                return cand.cells.map((cell, i) => {
                  const isOutcome = i === 3;
                  return (
                    <td
                      key={`${cand.candidateRunId}-${String(i)}`}
                      className={CELL_CLASS}
                      {...(isOutcome && sentence !== null
                        ? { 'aria-describedby': sentenceId }
                        : {})}
                    >
                      {cell.text}
                      {isOutcome && sentence !== null ? (
                        <span id={sentenceId} className="sr-only">
                          {sentence}
                        </span>
                      ) : null}
                      <SourceDisclosure
                        groups={cellSourceGroups(result, cell.sourceRunIds, cell.unrounded)}
                      />
                    </td>
                  );
                });
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
