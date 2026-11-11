// Comparison_Table model (Requirements 7.3, 9.3 to 9.6, 11.1, 11.2, 16.17). Pure. Every cell is
// copied from a stored delta entry; the only arithmetic is display rounding in `format.ts`.
import {
  D02_METRICS,
  type ComparisonResult,
  type D02Metric,
  type DeltaEntry,
} from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';
import type { MessageKey } from '../../../shared/i18n/i18n';
import {
  formatDelta,
  formatDeltaPercent,
  formatMetric,
  metricLabelKey,
  outcomeLabelKey,
  type Translator,
} from './format';

type RunId = ComparisonResult['baselineRunId'];

/** One displayed cell: its text, the runs it comes from and the stored number (Source control). */
export interface CellText {
  readonly text: string;
  readonly sourceRunIds: readonly RunId[];
  readonly unrounded?: number;
}

export interface CandidateCells {
  readonly candidateRunId: RunId;
  /** Value, delta, deltaPercent and outcome, in the order of `headers`. */
  readonly cells: readonly [CellText, CellText, CellText, CellText];
  readonly entry: DeltaEntry;
}

export interface TableRow {
  readonly metric: D02Metric;
  readonly header: string;
  readonly baseline: CellText;
  readonly perCandidate: readonly CandidateCells[];
}

export interface TableModel {
  readonly captionKey: MessageKey;
  readonly captionParams: Readonly<Record<string, string>>;
  readonly baselineRunId: RunId;
  readonly columns: readonly {
    readonly candidateRunId: RunId;
    readonly headers: readonly ['value', 'delta', 'deltaPercent', 'outcome'];
  }[];
  readonly rows: readonly TableRow[];
}

const HEADERS = ['value', 'delta', 'deltaPercent', 'outcome'] as const;

/** `null` when the result is not comparable (8.6): there is no table to render. */
export function buildComparisonTable(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
): TableModel | null {
  if (!r.comparable) return null;
  const rows: TableRow[] = [];
  for (const metric of D02_METRICS) {
    const entries = r.comparisonRunIds.flatMap((runId) =>
      r.deltas.filter((d) => d.metric === metric && d.candidateRunId === runId),
    );
    const first = entries[0];
    if (first === undefined) continue;
    const baseline: CellText = {
      text: formatMetric(first.baseline, first.unit, locale, t),
      sourceRunIds: [r.baselineRunId],
      unrounded: first.baseline,
    };
    const perCandidate = entries.map((entry): CandidateCells => {
      const both = [r.baselineRunId, entry.candidateRunId] as const;
      return {
        candidateRunId: entry.candidateRunId,
        entry,
        cells: [
          {
            text: formatMetric(entry.candidate, entry.unit, locale, t),
            sourceRunIds: [entry.candidateRunId],
            unrounded: entry.candidate,
          },
          {
            text: formatDelta(entry.delta, entry.unit, locale, t),
            sourceRunIds: both,
            unrounded: entry.delta,
          },
          {
            text: formatDeltaPercent(
              entry.deltaPercent,
              // A zero baseline is the only way a bare null percent arises (RF-06).
              entry.deltaPercentReason ?? (entry.baseline === 0 ? 'ZERO_BASELINE' : undefined),
              locale,
              t,
            ),
            sourceRunIds: both,
            ...(entry.deltaPercent === null ? {} : { unrounded: entry.deltaPercent }),
          },
          { text: t(outcomeLabelKey(entry.outcome)), sourceRunIds: both },
        ],
      };
    });
    rows.push({ metric, header: t(metricLabelKey(metric)), baseline, perCandidate });
  }
  return {
    captionKey:
      r.comparisonKind === 'DEMAND' ? 'comparison.table.captionDemand' : 'comparison.table.caption',
    captionParams: { baselineRunId: r.baselineRunId },
    baselineRunId: r.baselineRunId,
    columns: r.comparisonRunIds.map((candidateRunId) => ({ candidateRunId, headers: HEADERS })),
    rows,
  };
}
