// Shell for the public routes and the error pages that have no session (Requirements 3.1, 10.2,
// 10.3, 15.8): skip link, the language switcher, `<main>` and the one Live_Region. No Primary
// Navigation, no Account_Menu and no Label_Bar, because there is no Current_Role to act on.
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { LiveRegion } from '../../shared/a11y/LiveRegion';
import { Brand } from './Brand';
import { useT } from '../../shared/i18n/i18n';
import { ABOUT_PATH } from '../paths';
import { LanguageSwitcher } from './LanguageSwitcher';
import { RouteFocus, type TitleRouteId } from './RouteFocus';
import { SkipLink } from './SkipLink';

export function PublicShell(props: {
  readonly routeId: TitleRouteId;
  /** A reading-width page (About) instead of the narrow sign-in column. */
  readonly wide?: boolean;
  readonly children?: ReactNode;
}): ReactElement {
  const t = useT();
  return (
    <>
      <SkipLink />
      <header className="flex items-center justify-between gap-4 border-b border-line bg-raised px-6 py-2">
        <Brand label={t('common.appName')} />
        <div className="flex items-center gap-4">
          {props.routeId === 'about' ? null : <Link to={ABOUT_PATH}>{t('nav.about')}</Link>}
          <LanguageSwitcher />
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className={`mx-auto w-full px-6 ${props.wide === true ? 'max-w-3xl py-8' : 'max-w-md py-16'}`}
      >
        <RouteFocus routeId={props.routeId} />
        {props.children}
      </main>
      <LiveRegion />
    </>
  );
}
