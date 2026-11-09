// Layout_Shell (Requirements 9.1, 10.2 to 10.4, 11.1 to 11.4, 17.15). DOM and focus order:
// skip link, header, narrow notice, Label_Bar, main, one Live_Region.
import type { ReactElement, ReactNode } from 'react';
import { Outlet, useMatch } from 'react-router';
import { LiveRegion } from '../../shared/a11y/LiveRegion';
import { LabelBar, type LabelBarProps } from '../../shared/labels/LabelBar';
import { RealtimeHostMount } from '../../shared/realtime-host/RealtimeHostMount';
import { useCurrentRole } from '../../shared/session/permission-check';
import { useOptionalAppServices } from '../app-context';
import { Header } from './Header';
import { NarrowNotice } from './NarrowNotice';
import { RouteFocus, type TitleRouteId } from './RouteFocus';
import { SkipLink } from './SkipLink';

export interface LayoutShellProps {
  routeId: TitleRouteId;
  fallbackMode: LabelBarProps['fallbackMode'];
  onSignOut: () => void;
  /** Renders the header with only the language switcher and the Account_Menu (17.15). */
  noRole?: boolean;
  /** The route outlet; defaults to react-router's `<Outlet />`. */
  children?: ReactNode;
}

export function LayoutShell({
  routeId,
  fallbackMode,
  onSignOut,
  noRole = false,
  children,
}: LayoutShellProps): ReactElement {
  const role = useCurrentRole();
  const realtimeHost = useOptionalAppServices()?.realtimeHost;
  const match = useMatch('/projects/:projectId/*');
  const projectId = match?.params['projectId'] ?? null;
  return (
    <>
      <SkipLink />
      <Header
        variant={noRole ? 'noRole' : 'full'}
        role={role}
        projectId={projectId === null ? null : decodeURIComponent(projectId)}
        onSignOut={onSignOut}
      />
      <NarrowNotice />
      <LabelBar authenticated fallbackMode={fallbackMode} />
      <main id="main" tabIndex={-1}>
        <RouteFocus routeId={routeId} />
        {children ?? <Outlet />}
      </main>
      <LiveRegion />
      {realtimeHost === undefined ? null : <RealtimeHostMount host={realtimeHost} />}
    </>
  );
}
