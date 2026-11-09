// Config_Error_Page (Requirement 13.3): the only thing rendered when Runtime_Config is invalid.
// It is localized with the initial Locale and uses no router, session or Api_Client.
import { useEffect, type ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';

export function ConfigErrorPage(): ReactElement {
  const t = useT();
  const title = t('titles.configError');
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <main id="main">
      <h1>{title}</h1>
      <p role="alert">{t('config.notConfigured')}</p>
    </main>
  );
}
