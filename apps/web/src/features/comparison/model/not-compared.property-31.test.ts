// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LOCALES, translatorFor } from '../testing/i18n';
import { incomparableResult } from '../testing/arbitraries';
import { FIELD_LABEL_KEYS, buildMismatchLines } from './not-compared';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 31: Not-compared lines name every mismatch
  it('Property 31: Not-compared lines name every mismatch (Validates: Requirements 8.5)', () => {
    fc.assert(
      fc.property(incomparableResult, fc.constantFrom(...LOCALES), (result, locale) => {
        const t = translatorFor(locale);
        const lines = buildMismatchLines(result, t);
        expect(lines).toHaveLength(result.mismatches.length);
        result.mismatches.forEach((m, i) => {
          const line = lines[i];
          expect(line?.runId).toBe(m.runId);
          expect(line?.key).toBe('comparison.mismatchLine');
          expect(line?.params['field']).toBe(t(FIELD_LABEL_KEYS[m.field]));
          const shown = (v: string | number): string =>
            m.field === 'durationSeconds'
              ? t('comparison.durationValue', { n: String(v) })
              : String(v);
          expect(line?.params['baselineValue']).toBe(shown(m.baselineValue));
          expect(line?.params['candidateValue']).toBe(shown(m.candidateValue));
        });
      }),
    );
  });

  it('example: a seed mismatch reads "random seed differs: baseline 42, candidate 43"', () => {
    const t = translatorFor('en-US');
    const [line] = buildMismatchLines(
      {
        mismatches: [{ runId: 'run-a', field: 'seed', baselineValue: 42, candidateValue: 43 }],
      } as never,
      t,
    );
    expect(t(line?.key ?? 'comparison.mismatchLine', line?.params)).toBe(
      'random seed differs: baseline 42, candidate 43',
    );
  });
});
