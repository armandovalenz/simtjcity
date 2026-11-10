// Language switcher (Requirement 15.8): a labeled native select whose value is the active Locale.
import { useId, type ChangeEvent, type ReactElement } from 'react';
import { useLocale, useT } from '../../shared/i18n/i18n';
import { isSupportedLocale } from '../../shared/i18n/locale';

export function LanguageSwitcher(): ReactElement {
  const t = useT();
  const [locale, setLocale] = useLocale();
  const id = useId();
  const onChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    const next = event.target.value;
    if (isSupportedLocale(next)) setLocale(next);
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <label htmlFor={id}>{t('nav.language')}</label>
      <select id={id} value={locale} onChange={onChange}>
        <option value="es-MX">{t('locale.esMX')}</option>
        <option value="en-US">{t('locale.enUS')}</option>
      </select>
    </div>
  );
}
