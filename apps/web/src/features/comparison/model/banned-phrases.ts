// Banned_Wording_List matching (Requirements 11.8, 16.23). The matcher and the phrase list both
// come from the shell (`findBannedPhrases`, `BANNED_WORDING`); the feature declares no phrase.
import { BANNED_WORDING, findBannedPhrases } from '../../../shared';
import type { Locale } from '../../../shared/i18n/locale';

export { findBannedPhrases };

/** The phrases of the locale's part of the shell list found in `text`. */
export function bannedPhrasesIn(locale: Locale, text: string): string[] {
  return findBannedPhrases(text, BANNED_WORDING[locale]);
}
