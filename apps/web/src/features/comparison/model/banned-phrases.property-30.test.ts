import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BANNED_WORDING } from '../../../shared';
import type { Locale } from '../../../shared/i18n/locale';
import { findBannedPhrases } from './banned-phrases';

const LOCALE: fc.Arbitrary<Locale> = fc.constantFrom('en-US', 'es-MX');
// Safe words: none contains a banned phrase of either locale (asserted in the property).
const SAFE_WORDS = [
  'road',
  'segment',
  'simulated',
  'seconds',
  'baseline',
  'candidate',
  'mean',
  'run',
];
const safeText = fc.array(fc.constantFrom(...SAFE_WORDS), { minLength: 0, maxLength: 12 });

function randomCase(s: string, flips: readonly boolean[]): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charAt(i);
    out += flips[i % flips.length] === true ? ch.toUpperCase() : ch.toLowerCase();
  }
  return out;
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 30: Banned phrases are always found
  it('Property 30: Banned phrases are always found (Validates: Requirements 11.8)', () => {
    fc.assert(
      fc.property(
        LOCALE,
        safeText,
        fc.nat({ max: 20 }),
        fc.nat(),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        (locale, words, phraseIndex, position, flips) => {
          const phrases = BANNED_WORDING[locale];
          const other = BANNED_WORDING[locale === 'en-US' ? 'es-MX' : 'en-US'];
          expect(findBannedPhrases(words.join(' '), phrases)).toEqual([]);
          const phrase = phrases[phraseIndex % phrases.length] ?? '';
          const at = position % (words.length + 1);
          const withPhrase = [...words.slice(0, at), randomCase(phrase, flips), ...words.slice(at)];
          expect(findBannedPhrases(withPhrase.join(' '), phrases)).toContain(phrase);
          // A phrase of the other locale's part does not trigger this locale's check.
          const foreign = other.find(
            (p) => !phrases.some((q) => q.toLowerCase() === p.toLowerCase()),
          );
          if (foreign !== undefined) {
            expect(findBannedPhrases([...words, foreign].join(' '), phrases)).toEqual([]);
          }
        },
      ),
    );
  });

  it('example: a phrase inside a longer word is not a match, letter case is ignored', () => {
    expect(findBannedPhrases('the word becauses nothing', ['causes'])).toEqual([]);
    expect(findBannedPhrases('It CAUSES delay', ['causes'])).toEqual(['causes']);
  });
});
