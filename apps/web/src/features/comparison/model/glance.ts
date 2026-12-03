// "At a glance" cards (Requirement 18.3, 18.4). Pure. One group per candidate in
// `comparisonRunIds` order and one card per D-02 metric in D-02 order, never re-ordered. Every
// text is a stored value through `format.ts`; the counts are the number of entries per outcome.
import {
  D02_METRICS,
  type ComparisonResult,
  type D02Metric,
  type DeltaEntry,
} from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';
import {
  formatEntryPercent,
  formatMetric,
  metricLabelKey,
  outcomeLabelKey,
  type Translator,
} from './format';

export interface GlanceCard {
  readonly metric: D02Metric;
  readonly metricLabel: string;
  readonly percentText: string;
  readonly outcome: DeltaEntry['outcome'];
  readonly outcomeText: string;
  /** "{baseline value} → {candidate value}", each with its unit. */
  readonly changeText: string;
}

export interface GlanceGroup {
  readonly candidateRunId: string;
  readonly countsText: string;
  readonly cards: readonly GlanceCard[];
}

const countOf = (entries: readonly DeltaEntry[], outcome: DeltaEntry['outcome']): string =>
  String(entries.filter((e) => e.outcome === outcome).length);

/** `null` when the result is not comparable: there is nothing to show at a glance. */
export function buildGlance(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
): readonly GlanceGroup[] | null {
  if (!r.comparable) return null;
  return r.comparisonRunIds.map((candidateRunId) => {
    const entries = D02_METRICS.flatMap((metric) =>
      r.deltas.filter((d) => d.metric === metric && d.candidateRunId === candidateRunId),
    );
    return {
      candidateRunId,
      countsText: t('comparison.glance.counts', {
        better: countOf(entries, 'IMPROVED'),
        worse: countOf(entries, 'REGRESSED'),
        unchanged: countOf(entries, 'UNCHANGED'),
      }),
      cards: entries.map((entry) => ({
        metric: entry.metric,
        metricLabel: t(metricLabelKey(entry.metric)),
        percentText: formatEntryPercent(entry, locale, t),
        outcome: entry.outcome,
        outcomeText: t(outcomeLabelKey(entry.outcome)),
        changeText: t('comparison.glance.change', {
          from: formatMetric(entry.baseline, entry.unit, locale, t),
          to: formatMetric(entry.candidate, entry.unit, locale, t),
        }),
      })),
    };
  });
}
