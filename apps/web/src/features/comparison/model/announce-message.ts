// Live-region text when a result finishes loading (Requirement 11.5).
import type { ComparisonResult } from '@simtj/contracts';
import type { Translated } from '../../../shared/i18n/i18n';
import type { Translator } from './format';

export function loadedAnnouncement(r: ComparisonResult, t: Translator): Translated {
  return r.comparable
    ? t('comparison.announce.loaded', { n: String(r.comparisonRunIds.length) })
    : t('comparison.announce.notCompared', { k: String(r.mismatches.length) });
}
