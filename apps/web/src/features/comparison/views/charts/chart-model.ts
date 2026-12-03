// Chart models (Requirements 18.5 to 18.8). Pure. Every text is a stored value formatted by
// `model/format.ts`; the only arithmetic is the SVG layout and the scale geometry of `scale.ts`.
// Rows follow D-02 order and bars follow `comparisonRunIds` order; nothing is filtered, hidden or
// re-ordered by outcome. Both builders return `null` for a result that was not compared.
import { D02_METRICS, type ComparisonResult, type DeltaEntry } from '@simtj/contracts';
import type { Locale } from '../../../../shared/i18n/locale';
import type { MessageKey } from '../../../../shared/i18n/i18n';
import {
  formatDeltaPercent,
  formatEntryPercent,
  formatMetric,
  metricLabelKey,
  outcomeLabelKey,
  type Translator,
} from '../../model/format';
import {
  divergingBar,
  divergingTicks,
  divergingX,
  linearBar,
  linearMax,
  symmetricMax,
  type BarGeometry,
  type DivergingScale,
} from './scale';

/** The percent scale never shrinks below ±1%, so a tiny difference still shows as a bar. */
export const PERCENT_FLOOR = 1;
/** The longest run label drawn in a chart; longer labels end with "…" (the table has them in full). */
export const CHART_LABEL_MAX = 44;

export type LabelOf = (runId: string) => string;

const directionKey = (entry: DeltaEntry): MessageKey =>
  entry.betterDirection === 'LOWER'
    ? 'comparison.chart.lowerIsBetter'
    : 'comparison.chart.higherIsBetter';

export function chartLabel(label: string): string {
  return label.length > CHART_LABEL_MAX ? `${label.slice(0, CHART_LABEL_MAX - 1)}…` : label;
}

/** The delta entries of one metric, one per candidate in `comparisonRunIds` order. */
function entriesOf(r: ComparisonResult, metric: DeltaEntry['metric']): DeltaEntry[] {
  return r.comparisonRunIds.flatMap((runId) =>
    r.deltas.filter((d) => d.metric === metric && d.candidateRunId === runId),
  );
}

// --- Diverging percent chart -----------------------------------------------------------------

export const PERCENT_LAYOUT = Object.freeze({
  width: 640,
  plotLeft: 210,
  plotRight: 630,
  axisHeight: 24,
  rowGap: 14,
  minRowHeight: 40,
  band: 24,
  namedBand: 34,
});

export interface PercentBar {
  readonly candidateRunId: string;
  readonly runLabel: string;
  readonly deltaPercent: number | null;
  readonly percentText: string;
  readonly outcome: DeltaEntry['outcome'];
  readonly outcomeText: string;
  /** `null` when `deltaPercent` is null: no bar is drawn, only the text. */
  readonly bar: BarGeometry | null;
  /** The text sits on the other side of the zero axis from the bar, so it never covers the bar. */
  readonly textX: number;
  readonly textAnchor: 'start' | 'end';
  /** Top of the bar band, in SVG units. */
  readonly y: number;
}

export interface PercentRow {
  readonly metric: DeltaEntry['metric'];
  readonly metricLabel: string;
  readonly directionText: string;
  readonly y: number;
  readonly height: number;
  readonly bars: readonly PercentBar[];
}

export interface PercentChartModel {
  readonly scale: DivergingScale;
  readonly ticks: readonly { readonly x: number; readonly text: string }[];
  /** True when more than one candidate is drawn: each bar then carries its run label. */
  readonly showRunLabels: boolean;
  readonly rows: readonly PercentRow[];
  readonly height: number;
}

export function buildPercentChart(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
  labelOf: LabelOf,
): PercentChartModel | null {
  if (!r.comparable) return null;
  const L = PERCENT_LAYOUT;
  const half = (L.plotRight - L.plotLeft) / 2;
  const scale: DivergingScale = {
    center: L.plotLeft + half,
    half,
    max: symmetricMax(
      r.deltas.map((d) => d.deltaPercent),
      PERCENT_FLOOR,
    ),
  };
  const showRunLabels = r.comparisonRunIds.length > 1;
  const band = showRunLabels ? L.namedBand : L.band;
  const rows: PercentRow[] = [];
  let y = L.axisHeight;
  for (const metric of D02_METRICS) {
    const entries = entriesOf(r, metric);
    const first = entries[0];
    if (first === undefined) continue;
    const bars = entries.map((entry, i): PercentBar => {
      const value = entry.deltaPercent;
      const negative = value !== null && value < 0;
      return {
        candidateRunId: entry.candidateRunId,
        runLabel: chartLabel(labelOf(entry.candidateRunId)),
        deltaPercent: value,
        percentText: formatEntryPercent(entry, locale, t),
        outcome: entry.outcome,
        outcomeText: t(outcomeLabelKey(entry.outcome)),
        bar: value === null ? null : divergingBar(scale, value),
        textX: negative ? scale.center + 6 : scale.center - 6,
        textAnchor: negative ? 'start' : 'end',
        y: y + i * band,
      };
    });
    const bandsHeight = bars.length * band;
    const height = bandsHeight > L.minRowHeight ? bandsHeight : L.minRowHeight;
    rows.push({
      metric,
      metricLabel: t(metricLabelKey(metric)),
      directionText: t(directionKey(first)),
      y,
      height,
      bars,
    });
    y += height + L.rowGap;
  }
  return {
    scale,
    ticks: divergingTicks(scale).map((value) => ({
      x: divergingX(scale, value),
      text: formatDeltaPercent(value, undefined, locale, t),
    })),
    showRunLabels,
    rows,
    height: y,
  };
}

// --- Paired values chart (small multiples) ---------------------------------------------------

export const VALUES_LAYOUT = Object.freeze({
  width: 360,
  plotLeft: 0,
  plotLength: 232,
  titleHeight: 40,
  band: 32,
  bottom: 4,
});

export interface ValueBar {
  readonly runId: string;
  readonly role: 'BASELINE' | 'CANDIDATE';
  readonly runLabel: string;
  readonly valueText: string;
  readonly bar: BarGeometry;
  /** Where the value text starts: just after the end of the bar. */
  readonly textX: number;
  readonly y: number;
}

export interface ValuesPanel {
  readonly metric: DeltaEntry['metric'];
  readonly metricLabel: string;
  readonly directionText: string;
  readonly bars: readonly ValueBar[];
  readonly height: number;
}

export function buildValuesChart(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
  labelOf: LabelOf,
): readonly ValuesPanel[] | null {
  if (!r.comparable) return null;
  const L = VALUES_LAYOUT;
  const panels: ValuesPanel[] = [];
  for (const metric of D02_METRICS) {
    const entries = entriesOf(r, metric);
    const first = entries[0];
    if (first === undefined) continue;
    // Each metric has its own scale from 0 (small multiples are not compared across metrics).
    const scale = {
      start: L.plotLeft,
      length: L.plotLength,
      max: linearMax([first.baseline, ...entries.map((e) => e.candidate)]),
    };
    const runs = [
      { runId: r.baselineRunId, role: 'BASELINE' as const, value: first.baseline },
      ...entries.map((e) => ({
        runId: e.candidateRunId,
        role: 'CANDIDATE' as const,
        value: e.candidate,
      })),
    ];
    panels.push({
      metric,
      metricLabel: t(metricLabelKey(metric)),
      directionText: t(directionKey(first)),
      bars: runs.map((run, i): ValueBar => {
        const bar = linearBar(scale, run.value);
        return {
          runId: run.runId,
          role: run.role,
          runLabel: chartLabel(labelOf(run.runId)),
          valueText: formatMetric(run.value, first.unit, locale, t),
          bar,
          textX: bar.x + bar.width + 6,
          y: L.titleHeight + i * L.band,
        };
      }),
      height: L.titleHeight + runs.length * L.band + L.bottom,
    });
  }
  return panels;
}
