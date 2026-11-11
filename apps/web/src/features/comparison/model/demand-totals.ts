// Demand_Totals_Table model (Requirements 16.18 to 16.20). Pure: copies stored integers, no
// arithmetic. `null` unless the comparison is a DEMAND comparison.
import { VEHICLE_CLASSES, type ComparisonResult, type VehicleClass } from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';
import { formatNumber } from '../../../shared/i18n/format';
import type { Translator } from './format';

type DemandEntry = NonNullable<ComparisonResult['demandTotals']>[number];

export interface DemandTotalsColumn {
  readonly runId: DemandEntry['runId'];
  readonly demandRevisionId: DemandEntry['demandRevisionId'];
  readonly source: Readonly<{
    demandRevisionId: string;
    zoneSetRevisionId: string;
    manifestS3Key: string;
    manifestChecksum: string;
  }>;
}

export interface DemandTotalsModel {
  readonly columns: readonly DemandTotalsColumn[];
  readonly rows: readonly {
    readonly vehicleClass: VehicleClass;
    readonly cells: readonly string[];
  }[];
}

export function buildDemandTotalsTable(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
): DemandTotalsModel | null {
  if (r.comparisonKind !== 'DEMAND' || r.demandTotals === undefined) return null;
  const order = r.provenance.map((p) => p.runId);
  const entries = order
    .map((runId) => r.demandTotals?.find((e) => e.runId === runId))
    .filter((e): e is DemandEntry => e !== undefined);
  const columns = entries.map((e) => ({
    runId: e.runId,
    demandRevisionId: e.demandRevisionId,
    source: {
      demandRevisionId: e.demandRevisionId,
      zoneSetRevisionId: e.zoneSetRevisionId,
      manifestS3Key: e.manifestS3Key,
      manifestChecksum: e.manifestChecksum,
    },
  }));
  const rows = VEHICLE_CLASSES.filter((c) =>
    entries.some((e) => e.odTotalsByVehicleClass[c] !== 0),
  ).map((vehicleClass) => ({
    vehicleClass,
    cells: entries.map((e) => {
      const n = e.odTotalsByVehicleClass[vehicleClass];
      return n === 0
        ? t('comparison.demandTotals.notInRevision')
        : t('comparison.demandTotals.trips', { n: formatNumber(locale, n) });
    }),
  }));
  return { columns, rows };
}
