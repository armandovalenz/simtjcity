// Difference sentence (Requirements 11.5, 11.7, 11.9). Uses the stored delta only.
import type { DeltaEntry } from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';
import { formatAbsoluteDelta, metricLabelKey, type Translator } from './format';

/** `null` for a delta of 0: the outcome cell already says "No change". */
export function differenceSentence(
  entry: DeltaEntry,
  t: Translator,
  locale: Locale,
): string | null {
  if (entry.delta === 0) return null;
  return t(entry.delta > 0 ? 'comparison.sentence.higher' : 'comparison.sentence.lower', {
    metric: t(metricLabelKey(entry.metric)),
    value: formatAbsoluteDelta(entry.delta, entry.unit, locale, t),
  });
}
