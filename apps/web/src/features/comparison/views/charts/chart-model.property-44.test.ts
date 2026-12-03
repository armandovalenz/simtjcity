// @vitest-environment node
import { D02_METRICS, type ComparisonResult } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparableResult, incomparableResult } from '../../testing/arbitraries';
import { comparableFixture, g4Response, parsed } from '../../testing/fixtures';
import { LOCALES, translatorFor } from '../../testing/i18n';
import { formatDeltaPercent, formatEntryPercent, formatMetric } from '../../model/format';
import {
  BASELINE_FILL,
  CANDIDATE_FILL,
  OUTCOME_FILL,
  PERCENT_FLOOR,
  PERCENT_LAYOUT,
  VALUES_LAYOUT,
  buildPercentChart,
  buildValuesChart,
  chartLabel,
  wrapLabel,
} from './chart-model';
import { divergingTicks, linearMax, symmetricMax } from './scale';

const label = (runId: string): string => `label of ${runId}`;
const locale = fc.constantFrom(...LOCALES);
const magnitude = (n: number): number => Math.abs(n);

/** The stored delta entries in D-02 order, candidates in `comparisonRunIds` order. */
const expectedOrder = (r: ComparisonResult) =>
  D02_METRICS.flatMap((m) =>
    r.comparisonRunIds.flatMap((id) =>
      r.deltas.filter((d) => d.metric === m && d.candidateRunId === id),
    ),
  );

type Delta = ComparisonResult['deltas'][number];

/** A stored entry with `candidate`, and the delta, percent and outcome the contract requires. */
function entryWith(template: Delta, baseline: number, candidate: number, runId?: string): Delta {
  const delta = candidate - baseline;
  const better = template.betterDirection === 'LOWER' ? delta < 0 : delta > 0;
  return {
    metric: template.metric,
    unit: template.unit,
    betterDirection: template.betterDirection,
    candidateRunId: runId ?? template.candidateRunId,
    baseline,
    candidate,
    delta,
    ...(baseline === 0
      ? { deltaPercent: null, deltaPercentReason: 'ZERO_BASELINE' as const }
      : { deltaPercent: (delta / baseline) * 100 }),
    outcome: delta === 0 ? 'UNCHANGED' : better ? 'IMPROVED' : 'REGRESSED',
  };
}

/**
 * The comparable fixture with two candidates. `first` and `second` are the candidates' travel
 * times against the given baseline; a 0 baseline gives a null percent.
 */
function twoCandidates(baseline: number, first: number, second: number): ComparisonResult {
  const base = comparableFixture();
  const [d0, d1] = base.deltas;
  const [baselineRun, cand] = base.provenance;
  if (d0 === undefined || d1 === undefined || baselineRun === undefined || cand === undefined) {
    throw new Error('fixture has two deltas and two provenance entries');
  }
  return parsed('ComparisonResult', {
    ...base,
    comparisonRunIds: ['run-candidate0', 'run-candidate1'],
    deltas: [
      entryWith(d0, baseline, first),
      d1,
      entryWith(d0, baseline, second, 'run-candidate1'),
      { ...d1, candidateRunId: 'run-candidate1' },
    ],
    disclosures: [],
    provenance: [
      baselineRun,
      cand,
      {
        ...cand,
        runId: 'run-candidate1',
        scenarioVersionId: 'v000003',
        resultManifestS3Key: 'projects/prj-tijuana/runs/run-candidate1/result-manifest.json',
        metricsKey: 'projects/prj-tijuana/runs/run-candidate1/metrics.json',
      },
    ],
  });
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 44: Charts draw every stored entry on a symmetric scale with a 1% floor
  it('Property 44: Charts draw every stored entry on a symmetric scale with a 1% floor (Validates: Requirements 18.5, 18.6, 18.7, 18.8)', () => {
    fc.assert(
      fc.property(comparableResult, locale, (r, loc) => {
        const t = translatorFor(loc);
        const chart = buildPercentChart(r, t, loc, label);
        const values = buildValuesChart(r, t, loc, label);
        if (chart === null || values === null) throw new Error('a comparable result has charts');
        const L = PERCENT_LAYOUT;
        // Symmetric domain: the largest stored magnitude, never below the 1% floor.
        const stored = r.deltas.flatMap((d) => (d.deltaPercent === null ? [] : [d.deltaPercent]));
        const expectedMax = Math.max(PERCENT_FLOOR, ...stored.map(magnitude));
        expect(chart.max).toBe(expectedMax);
        expect(chart.domain).toEqual([-expectedMax, expectedMax]);
        // Five ticks at -max, -max/2, 0, +max/2, +max, with the shared percent text.
        expect(chart.ticks.map((tick) => tick.value)).toEqual([...divergingTicks(expectedMax)]);
        expect(chart.ticks[2]?.value).toBe(0);
        expect((chart.ticks[0]?.value ?? 0) + (chart.ticks[4]?.value ?? 1)).toBe(0);
        for (const tick of chart.ticks) {
          expect(tick.text).toBe(formatDeltaPercent(tick.value, undefined, loc, t));
        }
        // Every entry is drawn, in D-02 then `comparisonRunIds` order: nothing filtered or moved.
        const bars = chart.rows.flatMap((row) => row.bars.map((b) => ({ metric: row.metric, b })));
        const order = expectedOrder(r);
        expect(bars.map(({ metric, b }) => `${metric}/${b.candidateRunId}`)).toEqual(
          order.map((d) => `${d.metric}/${d.candidateRunId}`),
        );
        const many = r.comparisonRunIds.length > 1;
        expect(chart.showRunLabels).toBe(many);
        expect(chart.legend.map((e) => e.runId)).toEqual(r.comparisonRunIds);
        bars.forEach(({ b }, i) => {
          const entry = order[i];
          if (entry === undefined) throw new Error('same length');
          const index = r.comparisonRunIds.indexOf(entry.candidateRunId);
          expect(b.deltaPercent).toBe(entry.deltaPercent);
          expect(b.percentText).toBe(formatEntryPercent(entry, loc, t));
          expect(b.outcome).toBe(entry.outcome);
          expect(b.runLabel).toBe(chartLabel(label(entry.candidateRunId)));
          // The bar label always carries the outcome text; color only adds to it (11.3).
          expect(b.labelText).toBe(
            [many ? String(index + 1) : null, b.percentText, b.outcomeText]
              .filter((p) => p !== null)
              .join(' · '),
          );
          expect(b.fillClass).toBe(OUTCOME_FILL[entry.outcome][index]);
          // A null percent draws no bar, only its text at the zero axis.
          expect(b.drawn).toBe(entry.deltaPercent !== null);
          expect(b.plotValue).toBe(entry.deltaPercent ?? 0);
          expect(magnitude(b.plotValue)).toBeLessThanOrEqual(chart.max);
        });
        // Real pixel size: a fixed row height per candidate bar, at most 220px for one candidate.
        const perBars = r.comparisonRunIds.length * L.barBand;
        expect(chart.rowHeight).toBe(Math.max(L.minRowHeight, perBars));
        expect(chart.height).toBe(L.axisHeight + chart.rows.length * chart.rowHeight + L.bottom);
        if (!many) expect(chart.height).toBeLessThanOrEqual(220);
        for (const side of [chart.labelSpace.left, chart.labelSpace.right]) {
          expect(side).toBeGreaterThanOrEqual(L.minLabelSpace);
          expect(side).toBeLessThanOrEqual(L.maxLabelSpace);
        }
        for (const row of chart.rows) {
          expect(row.nameLines.length).toBeGreaterThan(0);
          expect(row.nameLines.length).toBeLessThanOrEqual(2);
          expect(row.showDirection).toBe(row.nameLines.length === 1);
        }
        // Values: one panel per D-02 metric in order, the baseline first and then every candidate.
        expect(values.panels.map((p) => p.metric)).toEqual(
          D02_METRICS.filter((m) => r.deltas.some((d) => d.metric === m)),
        );
        expect(values.legend.map((e) => e.runId)).toEqual([r.baselineRunId, ...r.comparisonRunIds]);
        for (const panel of values.panels) {
          const entries = order.filter((d) => d.metric === panel.metric);
          const first = entries[0];
          if (first === undefined) throw new Error('a panel has entries');
          expect(panel.bars.map((b) => b.runId)).toEqual([r.baselineRunId, ...r.comparisonRunIds]);
          expect(panel.bars.map((b) => b.value)).toEqual([
            first.baseline,
            ...entries.map((e) => e.candidate),
          ]);
          expect(panel.bars[0]?.role).toBe('BASELINE');
          expect(panel.bars[0]?.fillClass).toBe(BASELINE_FILL);
          panel.bars.slice(1).forEach((b, i) => {
            expect(b.role).toBe('CANDIDATE');
            expect(b.fillClass).toBe(CANDIDATE_FILL[i]);
          });
          // Each panel has its own 0-based domain that holds every bar.
          expect(panel.max).toBe(linearMax(panel.bars.map((b) => b.value)));
          expect(panel.max).toBeGreaterThan(0);
          for (const b of panel.bars) {
            expect(b.value).toBeLessThanOrEqual(panel.max);
            expect(b.valueText).toBe(formatMetric(b.value, first.unit, loc, t));
            expect(b.labelText.endsWith(` · ${b.valueText}`)).toBe(true);
          }
          expect(panel.height).toBe(
            Math.max(
              VALUES_LAYOUT.minHeight,
              VALUES_LAYOUT.top + panel.bars.length * VALUES_LAYOUT.band + VALUES_LAYOUT.bottom,
            ),
          );
        }
      }),
    );
    // Not compared: no chart at all.
    fc.assert(
      fc.property(incomparableResult, locale, (r, loc) => {
        const t = translatorFor(loc);
        expect(buildPercentChart(r, t, loc, label)).toBeNull();
        expect(buildValuesChart(r, t, loc, label)).toBeNull();
      }),
    );
  });
  describe('chart model examples', () => {
    const t = translatorFor('en-US');
    it('keeps the domain at ±1% when every percent is smaller, with ticks at ±1% and ±0.5%', () => {
      expect(symmetricMax([0.2, -0.5, null], PERCENT_FLOOR)).toBe(1);
      expect(symmetricMax([0.2, -3.5, null], PERCENT_FLOOR)).toBe(3.5);
      expect(symmetricMax([null], PERCENT_FLOOR)).toBe(1);
      expect(linearMax([0, 0])).toBe(1);
      expect(linearMax([3, 7.5, 0])).toBe(7.5);
      const base = comparableFixture();
      const [d0, d1] = base.deltas;
      if (d0 === undefined || d1 === undefined) throw new Error('fixture has two deltas');
      // -0.5% travel time and +0.25% throughput.
      const small = parsed('ComparisonResult', {
        ...base,
        deltas: [entryWith(d0, 120, 119.4), entryWith(d1, 1000, 1002.5)],
      });
      const chart = buildPercentChart(small, t, 'en-US', label);
      if (chart === null) throw new Error('comparable');
      expect(chart.max).toBe(1);
      expect(chart.domain).toEqual([-1, 1]);
      expect(chart.ticks.map((tick) => tick.text)).toEqual([
        '-1.0%',
        '-0.5%',
        '0.0%',
        '+0.5%',
        '+1.0%',
      ]);
      const travel = chart.rows[0]?.bars[0];
      const throughput = chart.rows[1]?.bars[0];
      expect(travel?.plotValue).toBeCloseTo(-0.5, 9);
      expect(travel?.labelText).toBe('-0.5% · Better');
      expect(travel?.fillClass).toBe('fill-on-success-container');
      expect(throughput?.plotValue).toBeCloseTo(0.25, 9);
      expect(throughput?.labelText).toBe('+0.3% · Better');
      // One candidate and two metrics: 24 + 2 × 32 + 4 px.
      expect(chart.height).toBe(92);
      // A larger stored percent widens the domain symmetrically.
      expect(buildPercentChart(base, t, 'en-US', label)?.domain).toEqual([-10, 10]);
    });
    it('draws no bar for a null percent and still shows its text and outcome', () => {
      // A zero baseline: both candidates have a null percent with the ZERO_BASELINE text.
      const chart = buildPercentChart(twoCandidates(0, 5, 0), t, 'en-US', label);
      if (chart === null) throw new Error('comparable');
      const [first] = chart.rows;
      const [nullBar, otherBar] = first?.bars ?? [];
      expect(nullBar?.drawn).toBe(false);
      expect(nullBar?.plotValue).toBe(0);
      expect(nullBar?.percentText).toBe('n/a (baseline is 0)');
      expect(nullBar?.outcomeText).toBe('Worse');
      expect(nullBar?.labelText).toBe('1 · n/a (baseline is 0) · Worse');
      expect(otherBar?.drawn).toBe(false);
      expect(otherBar?.outcomeText).toBe('No change');
      // The other metric keeps its bars.
      expect(chart.rows[1]?.bars.every((b) => b.drawn)).toBe(true);
    });
    it('numbers several candidates and steps their opacity, and draws the baseline once per panel', () => {
      const r = twoCandidates(120, 112.8, 123.6); // -6% and +3%
      const chart = buildPercentChart(r, t, 'en-US', label);
      const values = buildValuesChart(r, t, 'en-US', label);
      if (chart === null || values === null) throw new Error('comparable');
      expect(chart.showRunLabels).toBe(true);
      expect(chart.rows.map((row) => row.metric)).toEqual([
        'meanTravelTimeSeconds',
        'throughputVehicles',
      ]);
      expect(chart.legend.map((e) => [e.marker, e.name, e.runLabel])).toEqual([
        ['1', 'Candidate', 'label of run-candidate0'],
        ['2', 'Candidate', 'label of run-candidate1'],
      ]);
      expect(chart.rows[0]?.bars.map((b) => [b.labelText, b.fillClass])).toEqual([
        ['1 · -6.0% · Better', 'fill-on-success-container'],
        ['2 · +3.0% · Worse', 'fill-danger/70'],
      ]);
      // Two candidates: 56px per row.
      expect(chart.rowHeight).toBe(56);
      expect(values.legend.map((e) => [e.marker, e.name, e.swatchClass])).toEqual([
        [null, 'Baseline', 'bg-muted'],
        ['1', 'Candidate', 'bg-primary'],
        ['2', 'Candidate', 'bg-primary/70'],
      ]);
      expect(values.panels[0]?.bars.map((bar) => [bar.role, bar.labelText, bar.fillClass])).toEqual(
        [
          ['BASELINE', 'Baseline · 120.0 seconds', 'fill-muted'],
          ['CANDIDATE', '1 · 112.8 seconds', 'fill-primary'],
          ['CANDIDATE', '2 · 123.6 seconds', 'fill-primary/70'],
        ],
      );
      expect(values.panels[0]?.max).toBe(123.6);
      expect(values.panels[0]?.height).toBe(120);
      // A single candidate carries no number.
      const single = buildPercentChart(comparableFixture(), t, 'en-US', label);
      expect(single?.showRunLabels).toBe(false);
      expect(single?.rows[0]?.bars[0]?.marker).toBeNull();
      const singleValues = buildValuesChart(comparableFixture(), t, 'en-US', label);
      expect(singleValues?.panels[0]?.bars[1]?.labelText).toBe('Candidate · 108.0 seconds');
    });
    it('wraps a long metric name to two lines and then drops the direction text', () => {
      expect(wrapLabel('Mean travel time', 21, 2)).toEqual(['Mean travel time']);
      expect(wrapLabel('Vehículos que completaron su viaje', 21, 2)).toEqual([
        'Vehículos que',
        'completaron su viaje',
      ]);
      expect(wrapLabel('a b c d e f g h i j k l m n o p q r s t u v w x y z', 5, 2)).toEqual([
        'a b c',
        'd e …',
      ]);
      expect(wrapLabel('x'.repeat(30), 21, 2)).toEqual([`${'x'.repeat(20)}…`]);
      const es = translatorFor('es-MX');
      const chart = buildPercentChart(comparableFixture(), es, 'es-MX', label);
      const throughput = chart?.rows.find((row) => row.metric === 'throughputVehicles');
      expect(throughput?.nameLines).toEqual(['Vehículos que', 'completaron su viaje']);
      expect(throughput?.showDirection).toBe(false);
      const travel = chart?.rows.find((row) => row.metric === 'meanTravelTimeSeconds');
      expect(travel?.nameLines).toEqual(['Tiempo de viaje', 'promedio']);
      // The en-US names fit on one line, so the direction text stays under each of them.
      const en = buildPercentChart(comparableFixture(), t, 'en-US', label);
      expect(en?.rows.map((row) => [row.nameLines, row.showDirection, row.directionText])).toEqual([
        [['Mean travel time'], true, 'Lower is better'],
        [['Vehicles completed'], true, 'Higher is better'],
      ]);
    });
    it('cuts a long run label with an ellipsis and returns null charts for a result that was not compared', () => {
      const long = 'x'.repeat(60);
      expect(chartLabel(long)).toHaveLength(44);
      expect(chartLabel(long).endsWith('…')).toBe(true);
      expect(chartLabel('Zona Río · v2')).toBe('Zona Río · v2');
      const notCompared = g4Response('incomparable-seed-201.json');
      expect(buildPercentChart(notCompared, t, 'en-US', label)).toBeNull();
      expect(buildValuesChart(notCompared, t, 'en-US', label)).toBeNull();
    });
  });
});
