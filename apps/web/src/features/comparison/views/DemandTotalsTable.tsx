// Demand_Totals_Table (Requirements 16.18 to 16.20, P1). Stored integer trip totals per vehicle
// class and demand revision, each column with a Source disclosure for its demand revision.
import type { ComparisonResult } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useLocale, useT } from '../../../shared';
import { buildDemandTotalsTable } from '../model/demand-totals';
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

export function DemandTotalsTable({
  result,
}: {
  readonly result: ComparisonResult;
}): ReactElement | null {
  const t = useT();
  const [locale] = useLocale();
  const labelOf = useRunLabel();
  const model = buildDemandTotalsTable(result, t, locale);
  if (model === null) return null;
  return (
    <div className={TABLE_WRAP_CLASS}>
      <table className={TABLE_CLASS}>
        <caption className={CAPTION_CLASS}>{t('comparison.demandTotals.caption')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TH_CLASS}>
              {t('comparison.demandTotals.vehicleClass')}
            </th>
            {model.columns.map((c) => (
              <th key={c.runId} scope="col" className={TH_NUM_CLASS}>
                {labelOf(c.runId).named ? (
                  <span className="block font-normal">{labelOf(c.runId).label}</span>
                ) : null}
                {c.demandRevisionId}
                <SourceDisclosure
                  groups={[
                    [
                      {
                        labelKey: 'comparison.source.demandRevisionId',
                        value: c.source.demandRevisionId,
                      },
                      {
                        labelKey: 'comparison.source.zoneSetRevisionId',
                        value: c.source.zoneSetRevisionId,
                      },
                      {
                        labelKey: 'comparison.source.manifestS3Key',
                        value: c.source.manifestS3Key,
                      },
                      {
                        labelKey: 'comparison.source.manifestChecksum',
                        value: c.source.manifestChecksum,
                      },
                    ],
                  ]}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row) => (
            <tr key={row.vehicleClass} className={ROW_CLASS}>
              <th scope="row" className={ROW_HEADER_CLASS}>
                {t(`comparison.vehicleClass.${row.vehicleClass}`)}
              </th>
              {row.cells.map((cell, i) => (
                <td key={model.columns[i]?.runId ?? i} className={CELL_CLASS}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
