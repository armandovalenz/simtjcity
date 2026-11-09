// Shell for the public routes and the error pages that have no session (Requirements 3.1, 10.2,
// 10.3, 15.8): skip link, the language switcher, `<main>` and the one Live_Region. No Primary
// Navigation, no Account_Menu and no Label_Bar, because there is no Current_Role to act on.
import type { ReactElement, ReactNode } from 'react';
import { LiveRegion } from '../../shared/a11y/LiveRegion';
import { LanguageSwitcher } from './LanguageSwitcher';
import { RouteFocus, type TitleRouteId } from './RouteFocus';
import { SkipLink } from './SkipLink';

export function PublicShell(props: {
  readonly routeId: TitleRouteId;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <>
      <SkipLink />
      <header>
        <LanguageSwitcher />
      </header>
      <main id="main" tabIndex={-1}>
        <RouteFocus routeId={props.routeId} />
        {props.children}
      </main>
      <LiveRegion />
    </>
  );
}
