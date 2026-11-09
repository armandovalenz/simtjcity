// No_Role_Page (Requirement 17.15): a signed-in account with no Role group. The Layout_Shell
// no-role variant around it keeps only the language switcher and "Sign out".
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';

export function NoRolePage(): ReactElement {
  const t = useT();
  return (
    <>
      <h1>{t('titles.noRole')}</h1>
      <p>{t('auth.noRole')}</p>
    </>
  );
}
