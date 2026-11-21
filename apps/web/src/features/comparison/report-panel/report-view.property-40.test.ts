// @vitest-environment node
import { METRIC_UNITS, parseContract, type EvaluationReport } from '@simtj/contracts';
import { evaluationReportWithExtrasArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { LOCALES, translatorFor } from '../testing/i18n';
import { buildReportView } from './report-view';

const anyReport: fc.Arbitrary<EvaluationReport> = evaluationReportWithExtrasArbitrary
  .map((r) => parseContract('EvaluationReport', r))
  .filter((r): r is Extract<typeof r, { ok: true }> => r.ok)
  .map((r) => r.value);

const DIGITS = { seconds: 1, vehicles: 0, stops: 2 } as const;

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 40: The report view copies Finding values and report fields
  it('Property 40: The report view copies Finding values and report fields (Validates: Requirements 17.5, 17.7, 17.8, 17.9, 17.18)', () => {
    fc.assert(
      fc.property(anyReport, fc.constantFrom(...LOCALES), (report, locale) => {
        const view = buildReportView(report, translatorFor(locale), locale);
        const comparison = SHIPPED_CATALOGS[locale]['comparison'] ?? {};
        // Reference formatting written from the 9.5 rules, not from format.ts.
        const text = (value: number, unit: keyof typeof DIGITS, signed: boolean): string => {
          const d = DIGITS[unit];
          const options = {
            minimumFractionDigits: d,
            maximumFractionDigits: d,
            ...(signed ? { signDisplay: 'exceptZero' as const } : {}),
          };
          const form =
            new Intl.PluralRules(locale, options).select(value) === 'one' ? 'one' : 'other';
          return `${new Intl.NumberFormat(locale, options).format(value)} ${comparison[`units.${unit}.${form}`] ?? ''}`;
        };
        expect(view.findings).toHaveLength(report.comparable ? report.findings.length : 0);
        view.findings.forEach((f, i) => {
          const stored = report.findings[i];
          if (stored === undefined) throw new Error('missing finding');
          const unit = METRIC_UNITS[stored.metric];
          expect(f.metric).toBe(stored.metric);
          expect(f.candidateRunId).toBe(stored.candidateRunId);
          expect(f.baseline).toBe(text(stored.baseline, unit, false));
          expect(f.candidate).toBe(text(stored.candidate, unit, false));
          expect(f.delta).toBe(text(stored.delta, unit, true));
          expect(f.outcome).toBe(
            stored.outcome === undefined ? null : (comparison[`outcome.${stored.outcome}`] ?? null),
          );
          expect(f.evidence.map((e) => e.href)).toEqual(
            stored.evidenceRunIds.map((id) => `#run-${id}`),
          );
          expect(f.evidence.map((e) => e.runId)).toEqual(stored.evidenceRunIds);
        });
        expect(view.comparisonId).toBe(report.comparisonId);
        expect(view.baselineRunId).toBe(report.baselineRunId);
        expect(view.candidates.map((c) => c.runId)).toEqual(report.comparisonRunIds);
        for (const c of view.candidates) {
          expect(c.scenarioVersionId).toBe(
            report.scenarioVersionIds?.find((e) => e.runId === c.runId)?.scenarioVersionId ?? null,
          );
        }
        expect(view.limitations).toEqual(report.limitations);
        expect(view.caveats).toEqual(report.caveats ?? []);
        expect(view.recommendation).toBe(report.recommendation ?? '');
        expect(view.narrative).toBe(report.narrative);
        expect(view.demandKind).toBe(report.comparisonKind === 'DEMAND');
        expect(view.label).toBe('evaluation.label');
        if (!report.comparable) {
          expect(view.findings).toEqual([]);
          expect(view.comparabilityNotes).toEqual(report.comparabilityNotes ?? []);
        }
      }),
    );
  });
});
