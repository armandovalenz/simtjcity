// @vitest-environment node
import { D02_METRICS, type ComparisonResult } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparableResult, incomparableResult } from '../../testing/arbitraries';
import { comparableFixture, g4Response, parsed } from '../../testing/fixtures';
import { LOCALES, translatorFor } from '../../testing/i18n';
import { formatEntryPercent } from '../../model/format';
import {
  PERCENT_FLOOR,
  PERCENT_LAYOUT,
  VALUES_LAYOUT,
  buildPercentChart,
  buildValuesChart,
  chartLabel,
} from './chart-model';
import { divergingBar, symmetricMax } from './scale';

const label = (runId: string): string => `label of ${runId}`;
const locale = fc.constantFrom(...LOCALES);
const magnitude = (n: number): number => Math.abs(n);
const EPS = 1e-9;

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

        // Symmetric scale: the largest stored magnitude, never below the 1% floor.
        const stored = r.deltas.flatMap((d) => (d.deltaPercent === null ? [] : [d.deltaPercent]));
        const expectedMax = Math.max(PERCENT_FLOOR, ...stored.map(magnitude));
        expect(chart.scale.max).toBe(expectedMax);
        expect(chart.scale.center).toBe((L.plotLeft + L.plotRight) / 2);
        const [lo, , zero, , hi] = chart.ticks;
        expect(zero?.x).toBe(chart.scale.center);
        expect((lo?.x ?? 0) + (hi?.x ?? 0)).toBeCloseTo(2 * chart.scale.center, 9);

        // Every entry is drawn, in D-02 then `comparisonRunIds` order: nothing filtered or moved.
        const bars = chart.rows.flatMap((row) => row.bars.map((b) => ({ metric: row.metric, b })));
        const order = expectedOrder(r);
        expect(bars.map(({ metric, b }) => `${metric}/${b.candidateRunId}`)).toEqual(
          order.map((d) => `${d.metric}/${d.candidateRunId}`),
        );
        expect(chart.showRunLabels).toBe(r.comparisonRunIds.length > 1);

        bars.forEach(({ b }, i) => {
          const entry = order[i];
          if (entry === undefined) throw new Error('same length');
          expect(b.deltaPercent).toBe(entry.deltaPercent);
          expect(b.percentText).toBe(formatEntryPercent(entry, loc, t));
          expect(b.outcome).toBe(entry.outcome);
          expect(b.runLabel).toBe(chartLabel(label(entry.candidateRunId)));
          if (entry.deltaPercent === null) {
            // A null percent draws no bar, only its text.
            expect(b.bar).toBeNull();
            return;
          }
          const bar = b.bar;
          if (bar === null) throw new Error('a stored percent draws a bar');
          expect(bar.width).toBeGreaterThanOrEqual(0);
          expect(bar.x).toBeGreaterThanOrEqual(L.plotLeft - EPS);
          expect(bar.x + bar.width).toBeLessThanOrEqual(L.plotRight + EPS);
          // The bar starts or ends at the zero axis, on the side of its sign.
          if (entry.deltaPercent < 0) expect(bar.x + bar.width).toBeCloseTo(chart.scale.center, 9);
          else expect(bar.x).toBe(chart.scale.center);
          expect(bar.width).toBeCloseTo(
            (magnitude(entry.deltaPercent) / chart.scale.max) * chart.scale.half,
            9,
          );
        });

        // Values: one panel per D-02 metric in order, the baseline first and then every candidate.
        expect(values.map((p) => p.metric)).toEqual(
          D02_METRICS.filter((m) => r.deltas.some((d) => d.metric === m)),
        );
        for (const panel of values) {
          expect(panel.bars.map((b) => b.runId)).toEqual([r.baselineRunId, ...r.comparisonRunIds]);
          expect(panel.bars[0]?.role).toBe('BASELINE');
          for (const b of panel.bars) {
            expect(b.bar.width).toBeGreaterThanOrEqual(0);
            expect(b.bar.width).toBeLessThanOrEqual(VALUES_LAYOUT.plotLength + EPS);
          }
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

    it('keeps the scale at ±1% when every percent is smaller, so a 0.5% bar fills half of one side', () => {
      expect(symmetricMax([0.2, -0.5, null], PERCENT_FLOOR)).toBe(1);
      expect(symmetricMax([0.2, -3.5, null], PERCENT_FLOOR)).toBe(3.5);
      expect(symmetricMax([null], PERCENT_FLOOR)).toBe(1);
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
      expect(chart.scale.max).toBe(1);
      expect(chart.ticks.map((tick) => tick.text)).toEqual([
        '-1.0%',
        '-0.5%',
        '0.0%',
        '+0.5%',
        '+1.0%',
      ]);
      const half = chart.scale.half;
      const travel = chart.rows[0]?.bars[0]?.bar;
      const throughput = chart.rows[1]?.bars[0]?.bar;
      expect(travel?.x).toBeCloseTo(chart.scale.center - half / 2, 6);
      expect(travel?.width).toBeCloseTo(half / 2, 6);
      expect(throughput?.x).toBe(chart.scale.center);
      expect(throughput?.width).toBeCloseTo(half / 4, 6);
      // A larger stored percent widens the scale symmetrically.
      expect(buildPercentChart(base, t, 'en-US', label)?.scale.max).toBe(10);
      expect(divergingBar({ center: 0, half: 100, max: 10 }, -10)).toEqual({ x: -100, width: 100 });
    });

    it('draws no bar for a null percent and still shows its text and outcome', () => {
      // A zero baseline: both candidates have a null percent with the ZERO_BASELINE text.
      const chart = buildPercentChart(twoCandidates(0, 5, 0), t, 'en-US', label);
      if (chart === null) throw new Error('comparable');
      const [first] = chart.rows;
      const [nullBar, otherBar] = first?.bars ?? [];
      expect(nullBar?.bar).toBeNull();
      expect(nullBar?.percentText).toBe('n/a (baseline is 0)');
      expect(nullBar?.outcomeText).toBe('Worse');
      expect(otherBar?.bar).toBeNull();
      expect(otherBar?.outcomeText).toBe('No change');
      // The other metric keeps its bars.
      expect(chart.rows[1]?.bars.every((b) => b.bar !== null)).toBe(true);
    });

    it('draws one labeled bar per candidate in comparisonRunIds order, and the baseline once per panel', () => {
      const r = twoCandidates(120, 112.8, 123.6); // -6% and +3%
      const chart = buildPercentChart(r, t, 'en-US', label);
      const values = buildValuesChart(r, t, 'en-US', label);
      if (chart === null || values === null) throw new Error('comparable');
      expect(chart.showRunLabels).toBe(true);
      expect(chart.rows.map((row) => row.metric)).toEqual([
        'meanTravelTimeSeconds',
        'throughputVehicles',
      ]);
      expect(chart.rows[0]?.bars.map((b) => [b.runLabel, b.percentText])).toEqual([
        ['label of run-candidate0', '-6.0%'],
        ['label of run-candidate1', '+3.0%'],
      ]);
      // Bars of one row never overlap.
      const [a, b] = chart.rows[0]?.bars ?? [];
      expect((b?.y ?? 0) - (a?.y ?? 0)).toBe(PERCENT_LAYOUT.namedBand);
      expect(values[0]?.bars.map((bar) => [bar.role, bar.runLabel, bar.valueText])).toEqual([
        ['BASELINE', 'label of run-baseline0', '120.0 seconds'],
        ['CANDIDATE', 'label of run-candidate0', '112.8 seconds'],
        ['CANDIDATE', 'label of run-candidate1', '123.6 seconds'],
      ]);
      // A single candidate carries no per-bar run label.
      const single = buildPercentChart(comparableFixture(), t, 'en-US', label);
      expect(single?.showRunLabels).toBe(false);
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
