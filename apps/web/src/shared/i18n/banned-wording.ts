// Banned_Wording_List (Requirement 15.18, WS-6, A-22). `scenario-comparison` adds phrases later
// through a serialized shared-file PR.
import type { Locale } from './locale';

export const BANNED_WORDING: Readonly<Record<Locale, readonly string[]>> = Object.freeze({
  'en-US': Object.freeze([
    'will reduce',
    'will improve',
    'will increase',
    'will cut',
    'causes',
    'caused by',
    'predicts',
    'guarantees',
    'proves',
  ]),
  'es-MX': Object.freeze([
    'reducirá',
    'mejorará',
    'aumentará',
    'causa',
    'provocado por',
    'predice',
    'garantiza',
    'demuestra',
  ]),
});

const isLetter = (ch: string | undefined): boolean =>
  ch !== undefined && /^\p{L}$/u.test(ch);

/**
 * Returns the phrases that occur in `text`, case-insensitively, as whole phrases (a phrase inside
 * a longer word does not match). Pure, shared with the scenario-comparison copy check.
 */
export function findBannedPhrases(text: string, phrases: readonly string[]): string[] {
  const haystack = text.toLowerCase();
  const found: string[] = [];
  for (const phrase of phrases) {
    const needle = phrase.toLowerCase();
    if (needle === '') continue;
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(needle, from);
      if (at < 0) break;
      const before = at > 0 ? haystack[at - 1] : undefined;
      const after = haystack[at + needle.length];
      if (!isLetter(before) && !isLetter(after)) {
        found.push(phrase);
        break;
      }
      from = at + 1;
    }
  }
  return found;
}

export function findBannedWording(locale: Locale, text: string): string[] {
  return findBannedPhrases(text, BANNED_WORDING[locale]);
}
