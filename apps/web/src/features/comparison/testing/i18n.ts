// Test-only: a `t` over the shipped catalogs, so a test checks the text a user would see.
import { translate, SHIPPED_CATALOGS, type MessageKey } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { Translator } from '../model/format';

export function translatorFor(locale: Locale): Translator {
  return (key: MessageKey, params) => translate(SHIPPED_CATALOGS[locale], key, params);
}

export const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];
