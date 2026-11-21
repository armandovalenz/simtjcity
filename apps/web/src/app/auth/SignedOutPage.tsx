// Signed_Out_Page (Requirements 1.14, 3.1): public, with a link back to `/sign-in`.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { buttonClass, PageHeader, Panel } from '../../shared/ui';

export function SignedOutPage(): ReactElement {
  const t = useT();
  return (
    <Panel>
      <PageHeader title={t('titles.signedOut')} />
      <p className="mt-0 text-muted">{t('auth.signedOut')}</p>
      <Link to="/sign-in" className={buttonClass('primary', 'no-underline')}>
        {t('titles.signIn')}
      </Link>
    </Panel>
  );
}
