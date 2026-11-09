// Not_Found_Page (Requirements 13.3, 17.13): the catch-all and the answer for a route the Role may not open.
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';

export function NotFoundPage(): ReactElement {
  const t = useT();
  return <h1>{t('common.notFound')}</h1>;
}
