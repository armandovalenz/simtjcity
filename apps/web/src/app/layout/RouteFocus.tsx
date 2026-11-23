// Route focus (Requirement 10.3): on every location change, set the document title and move focus
// to the view's `<h1 tabIndex={-1}>`, falling back to `#main`.
import { useEffect, type ReactElement } from 'react';
import { useLocation } from 'react-router';
import { useT, type MessageKey } from '../../shared/i18n/i18n';

export type TitleRouteId =
  | 'signIn'
  | 'callback'
  | 'signedOut'
  | 'about'
  | 'projects'
  | 'overview'
  | 'editor'
  | 'playback'
  | 'live'
  | 'runs'
  | 'comparison'
  | 'members'
  | 'adminUsers'
  | 'notFound'
  | 'noRole';

export function RouteFocus({ routeId }: { routeId: TitleRouteId }): ReactElement {
  const t = useT();
  const { pathname } = useLocation();
  const title = t(`titles.${routeId}` satisfies MessageKey);
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    const main = document.getElementById('main');
    const heading = main?.querySelector<HTMLElement>('h1') ?? null;
    if (heading !== null) {
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading.focus();
    } else {
      main?.focus();
    }
  }, [pathname, routeId]);
  return <></>;
}
