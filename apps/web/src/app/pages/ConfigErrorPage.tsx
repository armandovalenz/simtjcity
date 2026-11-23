// Config_Error_Page (Requirement 13.3): the only thing rendered when Runtime_Config is invalid.
// It is localized with the initial Locale and uses no router, session or Api_Client.
import { useEffect, type ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { Banner, PageHeader, Panel } from '../../shared/ui';

export function ConfigErrorPage(): ReactElement {
  const t = useT();
  const title = t('titles.configError');
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <main id="main" className="mx-auto w-full max-w-lg px-6 py-16">
      <Panel>
        <PageHeader title={title} />
        <Banner tone="danger">{t('config.notConfigured')}</Banner>
      </Panel>
    </main>
  );
}
