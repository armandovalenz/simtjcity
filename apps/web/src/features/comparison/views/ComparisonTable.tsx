// Comparison_Table (Requirements 4.4, 7.3, 9.3, 9.6, 9.7, 11.1 to 11.3, 11.7, 16.17, 18.2). An HTML
// table with a caption, column and row headers and a Source control on every numeric cell. It has
// no sort, filter, collapse or hide control, and one cell class for every outcome. Column headers
// carry the run labels; the caption keeps the baseline runId next to the baseline's label, and
// falls back to the runId-only caption while the label is the runId itself.
import type { ComparisonResult } from '@simtj/contracts';
import { useId, type ReactElement } from 'react';
import { useLocale, useT } from '../../../shared';
import { differenceSentence } from '../model/sentence';
import { cellSourceGroups } from '../model/source-details';
import type { Notice } from '../model/notices';
import type { TableModel } from '../model/table-model';
import { useRunLabel } from './run-labels';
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

const SUB_HEADERS = ['value', 'delta', 'deltaPercent', 'outcome'] as const;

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
  const labelOf = useRunLabel();
  const baseline = labelOf(model.baselineRunId);
  const demand = result.comparisonKind === 'DEMAND';
  const caption = baseline.named
    ? t(demand ? 'comparison.table.captionDemandNamed' : 'comparison.table.captionNamed', {
        baselineLabel: baseline.label,
        baselineRunId: model.baselineRunId,
      })
    : t(model.captionKey, model.captionParams);
  const baselineHeader = t('comparison.table.baselineNamed', { label: baseline.label });
  /**
   * The column part of a cell's Source name: the candidate's label for its value cell, the
   * sub-column header ("Difference", "Percent difference", "Result") for the others.
   */
  const columnName = (candidateRunId: string, i: number): string =>
    i === 0
      ? t('comparison.table.candidateNamed', { label: labelOf(candidateRunId).label })
      : t(`comparison.table.${SUB_HEADERS[i] ?? 'value'}`);
  return (
    <div className={TABLE_WRAP_CLASS}>
      <table className={TABLE_CLASS}>
        <caption className={CAPTION_CLASS}>{caption}</caption>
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
              {baselineHeader}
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
                {t('comparison.table.candidateNamed', { label: labelOf(c.candidateRunId).label })}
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
                  label={t('comparison.source.buttonFor', {
                    metric: row.header,
                    column: baselineHeader,
                  })}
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
                        label={t('comparison.source.buttonFor', {
                          metric: row.header,
                          column: columnName(cand.candidateRunId, i),
                        })}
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
