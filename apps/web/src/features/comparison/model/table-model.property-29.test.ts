// @vitest-environment node
import { D02_METRICS, METRIC_UNITS, type MetricUnit } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { anyComparisonResult, comparableResult } from '../testing/arbitraries';
import { LOCALES, translatorFor } from '../testing/i18n';
import { buildComparisonTable } from './table-model';

const DIGITS: Readonly<Record<MetricUnit, number>> = { seconds: 1, vehicles: 0, stops: 2 };
const locale: fc.Arbitrary<Locale> = fc.constantFrom(...LOCALES);

// Reference formatting, written from the display rules of 9.5 and the platform's Intl.
function reference(locale: Locale, value: number, unit: MetricUnit, signed: boolean): string {
  const d = DIGITS[unit];
  const options = { minimumFractionDigits: d, maximumFractionDigits: d };
  const number = new Intl.NumberFormat(locale, {
    ...options,
    ...(signed ? { signDisplay: 'exceptZero' as const } : {}),
  }).format(value);
  const form = new Intl.PluralRules(locale, options).select(value) === 'one' ? 'one' : 'other';
  const word = SHIPPED_CATALOGS[locale]['comparison']?.[`units.${unit}.${form}`] ?? '';
  return `${number} ${word}`;
}

function referencePercent(
  locale: Locale,
  percent: number | null,
  reason: string | undefined,
  baseline: number,
): string {
  const text = SHIPPED_CATALOGS[locale]['comparison'] ?? {};
  if (percent === null) {
    const effective = reason ?? (baseline === 0 ? 'ZERO_BASELINE' : '');
    if (effective === 'ZERO_BASELINE') return text['percentNotAvailable'] ?? '';
    if (effective === 'OUT_OF_RANGE') return text['percentOutOfRange'] ?? '';
    return text['percentNotComputable'] ?? '';
  }
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  }).format(percent);
  return `${number}%`;
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 29: The Comparison_Table copies and formats stored values
  it('Property 29: The Comparison_Table copies and formats stored values (Validates: Requirements 9.3, 9.4, 9.5, 9.6, 11.2, 7.3, 8.6, 16.17)', () => {
    fc.assert(
      fc.property(anyComparisonResult, locale, (result, loc) => {
        const t = translatorFor(loc);
        const model = buildComparisonTable(result, t, loc);
        expect(model === null).toBe(!result.comparable);
      }),
    );
    fc.assert(
      fc.property(comparableResult, locale, (result, loc) => {
        const t = translatorFor(loc);
        const model = buildComparisonTable(result, t, loc);
        if (model === null) throw new Error('a comparable result has a table');
        expect(model.rows.map((r) => r.metric)).toEqual([...D02_METRICS]);
        expect(model.columns.map((c) => c.candidateRunId)).toEqual(result.comparisonRunIds);
        const demand = result.comparisonKind === 'DEMAND';
        expect(model.captionKey).toBe(
          demand ? 'comparison.table.captionDemand' : 'comparison.table.caption',
        );
        if (loc === 'en-US') {
          expect(t(model.captionKey, model.captionParams).includes('Demand comparison')).toBe(
            demand,
          );
        }
        for (const row of model.rows) {
          expect(row.perCandidate.map((c) => c.candidateRunId)).toEqual(result.comparisonRunIds);
          for (const cand of row.perCandidate) {
            const e = result.deltas.find(
              (d) => d.metric === row.metric && d.candidateRunId === cand.candidateRunId,
            );
            if (e === undefined) throw new Error('every candidate has an entry per metric');
            const unit = METRIC_UNITS[row.metric];
            // Baseline cell.
            expect(row.baseline.text).toBe(reference(loc, e.baseline, unit, false));
            expect(row.baseline.sourceRunIds).toEqual([result.baselineRunId]);
            expect(row.baseline.unrounded).toBe(e.baseline);
            const [value, delta, percent, outcome] = cand.cells;
            expect(value.text).toBe(reference(loc, e.candidate, unit, false));
            expect(value.sourceRunIds).toEqual([cand.candidateRunId]);
            expect(value.unrounded).toBe(e.candidate);
            expect(delta.text).toBe(reference(loc, e.delta, unit, true));
            expect(delta.sourceRunIds).toEqual([result.baselineRunId, cand.candidateRunId]);
            expect(delta.unrounded).toBe(e.delta);
            expect(percent.text).toBe(
              referencePercent(loc, e.deltaPercent, e.deltaPercentReason, e.baseline),
            );
            expect(percent.sourceRunIds).toEqual([result.baselineRunId, cand.candidateRunId]);
            expect(percent.unrounded).toBe(e.deltaPercent ?? undefined);
            expect(outcome.text).toBe(t(`comparison.outcome.${e.outcome}`));
            expect(outcome.sourceRunIds).toEqual([result.baselineRunId, cand.candidateRunId]);
          }
        }
      }),
    );
  });

  it('a null percent is never shown as 0, Infinity or NaN', () => {
    fc.assert(
      fc.property(comparableResult, locale, (result, loc) => {
        const t = translatorFor(loc);
        const model = buildComparisonTable(result, t, loc);
        for (const row of model?.rows ?? []) {
          for (const cand of row.perCandidate) {
            const text = cand.cells[2].text;
            if (cand.entry.deltaPercent === null) {
              expect(text).toMatch(/^n\/d|^n\/a/);
              expect(text).not.toMatch(/Infinity|NaN|^[+-]?0(\.0)?%/);
            }
          }
        }
      }),
    );
  });
});
