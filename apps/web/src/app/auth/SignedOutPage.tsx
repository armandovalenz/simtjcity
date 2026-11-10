// Signed_Out_Page (Requirements 1.14, 3.1): public, with a link back to `/sign-in`.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';

export function SignedOutPage(): ReactElement {
  const t = useT();
  return (
    <>
      <h1>{t('titles.signedOut')}</h1>
      <p>{t('auth.signedOut')}</p>
      <Link to="/sign-in">{t('titles.signIn')}</Link>
    </>
  );
}
