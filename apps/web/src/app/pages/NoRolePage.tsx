// No_Role_Page (Requirement 17.15): a signed-in account with no Role group. The Layout_Shell
// no-role variant around it keeps only the language switcher and "Sign out".
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { Banner, PageContainer, PageHeader } from '../../shared/ui';

export function NoRolePage(): ReactElement {
  const t = useT();
  return (
    <PageContainer>
      <PageHeader title={t('titles.noRole')} />
      <Banner>{t('auth.noRole')}</Banner>
    </PageContainer>
  );
}
