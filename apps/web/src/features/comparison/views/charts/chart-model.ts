// Chart models (Requirements 18.5 to 18.8). Pure. Every text is a stored value formatted by
// `model/format.ts`; the only arithmetic is layout (pixel sizes) and the domains of `scale.ts`.
// Recharts draws the bars from these models; it never sees a number the model did not hand it.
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
import { divergingTicks, linearMax, symmetricMax } from './scale';

/** The percent scale never shrinks below ±1%, so a tiny difference still shows as a bar. */
export const PERCENT_FLOOR = 1;
/** The longest run label drawn in a chart legend; longer labels end with "…" (the table has them in full). */
export const CHART_LABEL_MAX = 44;

export type LabelOf = (runId: string) => string;

// --- Palette ---------------------------------------------------------------------------------
// Design-system tokens only, as Tailwind `fill-*` / `bg-*` classes (ADR-012). A class rule beats an
// SVG presentation attribute, and no hex color is passed to Recharts. The class lists are literal
// so Tailwind finds them. Color only adds to the Better/Worse/No change text (11.3).

/** The fill of a percent bar by outcome; the index is the candidate's place in `comparisonRunIds`. */
export const OUTCOME_FILL: Readonly<Record<DeltaEntry['outcome'], readonly string[]>> = {
  IMPROVED: [
    'fill-on-success-container',
    'fill-on-success-container/70',
    'fill-on-success-container/50',
    'fill-on-success-container/35',
  ],
  REGRESSED: ['fill-danger', 'fill-danger/70', 'fill-danger/50', 'fill-danger/35'],
  UNCHANGED: ['fill-muted', 'fill-muted/70', 'fill-muted/50', 'fill-muted/35'],
};
export const BASELINE_FILL = 'fill-muted';
export const BASELINE_SWATCH = 'bg-muted';
export const CANDIDATE_FILL: readonly string[] = [
  'fill-primary',
  'fill-primary/70',
  'fill-primary/50',
  'fill-primary/35',
];
export const CANDIDATE_SWATCH: readonly string[] = [
  'bg-primary',
  'bg-primary/70',
  'bg-primary/50',
  'bg-primary/35',
];

const step = (list: readonly string[], i: number): string => list[i] ?? list[list.length - 1] ?? '';

const directionKey = (entry: DeltaEntry): MessageKey =>
  entry.betterDirection === 'LOWER'
    ? 'comparison.chart.lowerIsBetter'
    : 'comparison.chart.higherIsBetter';

export function chartLabel(label: string): string {
  return label.length > CHART_LABEL_MAX ? `${label.slice(0, CHART_LABEL_MAX - 1)}…` : label;
}

/**
 * Greedy word wrap into at most `maxLines` lines of `maxChars` characters; text that still does not
 * fit ends with "…". A chart axis has no text measurement, so the budget is in characters.
 */
export function wrapLabel(text: string, maxChars: number, maxLines: number): readonly string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line === '' ? word : `${line} ${word}`;
    if (next.length <= maxChars || line === '') {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  if (lines.length <= maxLines) return lines.map((l) => cut(l, maxChars));
  const kept = lines.slice(0, maxLines);
  const last = kept[maxLines - 1] ?? '';
  kept[maxLines - 1] = `${last.slice(0, maxChars - 1)}…`;
  return kept.map((l) => cut(l, maxChars));
}

function cut(line: string, maxChars: number): string {
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}

/** The delta entries of one metric, one per candidate in `comparisonRunIds` order. */
function entriesOf(r: ComparisonResult, metric: DeltaEntry['metric']): DeltaEntry[] {
  return r.comparisonRunIds.flatMap((runId) =>
    r.deltas.filter((d) => d.metric === metric && d.candidateRunId === runId),
  );
}

/**
 * One run in a chart legend: its role name, its Run_Label and, with several candidates, the
 * candidate number that its bar labels carry.
 */
export interface LegendEntry {
  readonly runId: string;
  readonly role: 'BASELINE' | 'CANDIDATE';
  readonly name: string;
  readonly marker: string | null;
  readonly runLabel: string;
  readonly swatchClass: string;
}

function candidateLegend(
  r: ComparisonResult,
  t: Translator,
  labelOf: LabelOf,
): readonly LegendEntry[] {
  const many = r.comparisonRunIds.length > 1;
  return r.comparisonRunIds.map((runId, i) => ({
    runId,
    role: 'CANDIDATE',
    name: t('comparison.runs.candidate'),
    marker: many ? String(i + 1) : null,
    runLabel: chartLabel(labelOf(runId)),
    swatchClass: step(CANDIDATE_SWATCH, i),
  }));
}

// --- Diverging percent chart -----------------------------------------------------------------

/** Pixel layout of the percent chart; text is 12px and never scales with the container. */
export const PERCENT_LAYOUT = Object.freeze({
  /** Y axis with the metric names. */
  axisWidth: 150,
  /** X axis with the percent ticks, above the bars. */
  axisHeight: 24,
  bottom: 4,
  barSize: 14,
  /** Row height per candidate bar. */
  barBand: 28,
  /** A row is never shorter than its two label lines. */
  minRowHeight: 32,
  /** Characters per Y axis line at 12px in 150px (an estimate, no text measurement). */
  labelChars: 21,
  /** Estimated width of one 12px character, for the room a bar label needs. */
  charWidth: 6.5,
  labelGap: 6,
  minLabelSpace: 48,
  maxLabelSpace: 176,
});

export interface PercentBar {
  readonly candidateRunId: string;
  readonly marker: string | null;
  readonly runLabel: string;
  readonly deltaPercent: number | null;
  readonly percentText: string;
  readonly outcome: DeltaEntry['outcome'];
  readonly outcomeText: string;
  /** The bar-end label, for example "-0.9% · Better", or "2 · -0.9% · Better" with several candidates. */
  readonly labelText: string;
  /** False when `deltaPercent` is null: no bar is drawn, only the label at the zero axis. */
  readonly drawn: boolean;
  /** The value Recharts places: the stored percent, or the zero axis when there is none. */
  readonly plotValue: number;
  readonly fillClass: string;
}

export interface PercentRow {
  readonly metric: DeltaEntry['metric'];
  readonly metricLabel: string;
  /** The metric name, wrapped to at most two Y axis lines. */
  readonly nameLines: readonly string[];
  readonly directionText: string;
  /** "Lower/Higher is better" is shown under a one-line name and dropped under a two-line one. */
  readonly showDirection: boolean;
  readonly bars: readonly PercentBar[];
}

export interface PercentChartModel {
  readonly max: number;
  readonly domain: readonly [number, number];
  readonly ticks: readonly { readonly value: number; readonly text: string }[];
  /** True when more than one candidate is drawn: bar labels then carry the candidate number. */
  readonly showRunLabels: boolean;
  readonly legend: readonly LegendEntry[];
  readonly rows: readonly PercentRow[];
  readonly rowHeight: number;
  readonly height: number;
  /** Room outside the ±max ends for the bar-end labels, in px. */
  readonly labelSpace: { readonly left: number; readonly right: number };
}

function labelRoom(text: string): number {
  const L = PERCENT_LAYOUT;
  const room = L.labelGap + 4 + text.length * L.charWidth;
  if (room < L.minLabelSpace) return L.minLabelSpace;
  return room > L.maxLabelSpace ? L.maxLabelSpace : room;
}

export function buildPercentChart(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
  labelOf: LabelOf,
): PercentChartModel | null {
  if (!r.comparable) return null;
  const L = PERCENT_LAYOUT;
  const max = symmetricMax(
    r.deltas.map((d) => d.deltaPercent),
    PERCENT_FLOOR,
  );
  const legend = candidateLegend(r, t, labelOf);
  const showRunLabels = r.comparisonRunIds.length > 1;
  let left: number = L.minLabelSpace;
  let right: number = L.minLabelSpace;
  const rows: PercentRow[] = [];
  for (const metric of D02_METRICS) {
    const entries = entriesOf(r, metric);
    const first = entries[0];
    if (first === undefined) continue;
    const bars = entries.map((entry): PercentBar => {
      const index = r.comparisonRunIds.indexOf(entry.candidateRunId);
      const marker = legend[index]?.marker ?? null;
      const percentText = formatEntryPercent(entry, locale, t);
      const outcomeText = t(outcomeLabelKey(entry.outcome));
      const labelText = [marker, percentText, outcomeText]
        .filter((p): p is string => p !== null)
        .join(' · ');
      const value = entry.deltaPercent;
      if (value !== null) {
        const room = labelRoom(labelText);
        if (value < 0 && room > left) left = room;
        if (value >= 0 && room > right) right = room;
      }
      return {
        candidateRunId: entry.candidateRunId,
        marker,
        runLabel: chartLabel(labelOf(entry.candidateRunId)),
        deltaPercent: value,
        percentText,
        outcome: entry.outcome,
        outcomeText,
        labelText,
        drawn: value !== null,
        plotValue: value ?? 0,
        fillClass: step(OUTCOME_FILL[entry.outcome], index),
      };
    });
    const metricLabel = t(metricLabelKey(metric));
    const nameLines = wrapLabel(metricLabel, L.labelChars, 2);
    rows.push({
      metric,
      metricLabel,
      nameLines,
      directionText: t(directionKey(first)),
      showDirection: nameLines.length === 1,
      bars,
    });
  }
  const perBars = r.comparisonRunIds.length * L.barBand;
  const rowHeight = perBars > L.minRowHeight ? perBars : L.minRowHeight;
  return {
    max,
    domain: [-max, max],
    ticks: divergingTicks(max).map((value) => ({
      value,
      text: formatDeltaPercent(value, undefined, locale, t),
    })),
    showRunLabels,
    legend,
    rows,
    rowHeight,
    height: L.axisHeight + rows.length * rowHeight + L.bottom,
    labelSpace: { left, right },
  };
}

// --- Paired values chart (small multiples) ---------------------------------------------------

/** Pixel layout of one values card chart. */
export const VALUES_LAYOUT = Object.freeze({
  minHeight: 120,
  /** Room above the first bar for its label. */
  top: 6,
  /** Height per run: a 12px label line over the bar. */
  band: 30,
  bottom: 2,
  barSize: 12,
});

export interface ValueBar {
  readonly runId: string;
  readonly role: 'BASELINE' | 'CANDIDATE';
  readonly runLabel: string;
  /** The stored value Recharts places on the 0-based domain. */
  readonly value: number;
  readonly valueText: string;
  /** The label above the bar, for example "Baseline · 120.0 seconds" or "2 · 112.8 seconds". */
  readonly labelText: string;
  readonly fillClass: string;
}

export interface ValuesPanel {
  readonly metric: DeltaEntry['metric'];
  readonly metricLabel: string;
  readonly directionText: string;
  /** The panel's own domain is [0, max] (small multiples are not compared across metrics). */
  readonly max: number;
  readonly bars: readonly ValueBar[];
  readonly height: number;
}

export interface ValuesChartModel {
  readonly legend: readonly LegendEntry[];
  readonly panels: readonly ValuesPanel[];
}

export function buildValuesChart(
  r: ComparisonResult,
  t: Translator,
  locale: Locale,
  labelOf: LabelOf,
): ValuesChartModel | null {
  if (!r.comparable) return null;
  const L = VALUES_LAYOUT;
  const baselineName = t('comparison.runs.baseline');
  const candidates = candidateLegend(r, t, labelOf);
  const legend: LegendEntry[] = [
    {
      runId: r.baselineRunId,
      role: 'BASELINE',
      name: baselineName,
      marker: null,
      runLabel: chartLabel(labelOf(r.baselineRunId)),
      swatchClass: BASELINE_SWATCH,
    },
    ...candidates,
  ];
  const panels: ValuesPanel[] = [];
  for (const metric of D02_METRICS) {
    const entries = entriesOf(r, metric);
    const first = entries[0];
    if (first === undefined) continue;
    const runs = [
      { runId: r.baselineRunId, value: first.baseline, index: -1 },
      ...entries.map((e) => ({
        runId: e.candidateRunId,
        value: e.candidate,
        index: r.comparisonRunIds.indexOf(e.candidateRunId),
      })),
    ];
    const height = L.top + runs.length * L.band + L.bottom;
    panels.push({
      metric,
      metricLabel: t(metricLabelKey(metric)),
      directionText: t(directionKey(first)),
      max: linearMax(runs.map((run) => run.value)),
      bars: runs.map((run): ValueBar => {
        const valueText = formatMetric(run.value, first.unit, locale, t);
        const legendEntry = run.index < 0 ? undefined : candidates[run.index];
        const tag =
          legendEntry === undefined ? baselineName : (legendEntry.marker ?? legendEntry.name);
        return {
          runId: run.runId,
          role: run.index < 0 ? 'BASELINE' : 'CANDIDATE',
          runLabel: chartLabel(labelOf(run.runId)),
          value: run.value,
          valueText,
          labelText: `${tag} · ${valueText}`,
          fillClass: run.index < 0 ? BASELINE_FILL : step(CANDIDATE_FILL, run.index),
        };
      }),
      height: height > L.minHeight ? height : L.minHeight,
    });
  }
  return { legend, panels };
}
