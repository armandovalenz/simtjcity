// @vitest-environment node
import { METRIC_UNITS } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { anyComparisonResult, comparableResult } from '../testing/arbitraries';
import { LOCALES, translatorFor } from '../testing/i18n';
import { loadedAnnouncement } from './announce-message';
import { differenceSentence } from './sentence';

const DIGITS = { seconds: 1, vehicles: 0, stops: 2 } as const;

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 36: Sentences and announcements use the stored numbers
  it('Property 36: Sentences and announcements use the stored numbers (Validates: Requirements 11.5, 11.7)', () => {
    fc.assert(
      fc.property(comparableResult, fc.constantFrom(...LOCALES), (result, locale) => {
        const t = translatorFor(locale);
        const catalog = SHIPPED_CATALOGS[locale]['comparison'] ?? {};
        for (const entry of result.deltas) {
          const sentence = differenceSentence(entry, t, locale);
          if (entry.delta === 0) {
            expect(sentence).toBeNull();
            continue;
          }
          const unit = METRIC_UNITS[entry.metric];
          const d = DIGITS[unit];
          const options = { minimumFractionDigits: d, maximumFractionDigits: d };
          const abs = Math.abs(entry.delta);
          const form =
            new Intl.PluralRules(locale, options).select(abs) === 'one' ? 'one' : 'other';
          const value = `${new Intl.NumberFormat(locale, options).format(abs)} ${catalog[`units.${unit}.${form}`] ?? ''}`;
          const template = catalog[entry.delta > 0 ? 'sentence.higher' : 'sentence.lower'] ?? '';
          expect(sentence).toBe(
            template
              .replace('{metric}', catalog[`metrics.${entry.metric}`] ?? '')
              .replace('{value}', value),
          );
          expect(sentence).toContain(
            locale === 'en-US'
              ? entry.delta > 0
                ? 'higher'
                : 'lower'
              : entry.delta > 0
                ? 'mayor'
                : 'menor',
          );
        }
      }),
    );
    fc.assert(
      fc.property(anyComparisonResult, fc.constantFrom(...LOCALES), (result, locale) => {
        const t = translatorFor(locale);
        const catalog = SHIPPED_CATALOGS[locale]['comparison'] ?? {};
        const expected = result.comparable
          ? (catalog['announce.loaded'] ?? '').replace(
              '{n}',
              String(result.comparisonRunIds.length),
            )
          : (catalog['announce.notCompared'] ?? '').replace(
              '{k}',
              String(result.mismatches.length),
            );
        expect(loadedAnnouncement(result, t)).toBe(expected);
      }),
    );
  });
});
