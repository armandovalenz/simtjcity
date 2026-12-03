// Layout_Shell (Requirements 9.1, 10.2 to 10.4, 11.1 to 11.4, 17.15). DOM and focus order:
// skip link, header, narrow notice, Label_Bar, main, one Live_Region. On a project screen the
// guided tour (`shared/tour`) is available from the Account_Menu and starts once on the first visit
// when `AppServices.tourStorage` is provided.
import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Outlet, useMatch } from 'react-router';
import { LiveRegion } from '../../shared/a11y/LiveRegion';
import { LabelBar, type LabelBarProps } from '../../shared/labels/LabelBar';
import { HelperBridgeProvider } from '../../shared/helper/helper-bridge';
import { HelperDockBody, HelperDockProvider } from '../../shared/helper/helper-dock';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { RealtimeHostMount } from '../../shared/realtime-host/RealtimeHostMount';
import { useCurrentRole } from '../../shared/session/permission-check';
import { TourProvider } from '../../shared/tour/tour-context';
import { useOptionalAppServices } from '../app-context';
import { ProjectChromeContext } from './chrome-context';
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
  /** Map pages: the shell fills the viewport (`100dvh`), `<main>` takes the remaining height with
   *  `min-h-0`, and the Label_Bar moves to the bottom as the page status bar (visual order only;
   *  DOM order and focus order are unchanged). The page content should use `h-full`. */
  fullHeight?: boolean;
  /** The route outlet; defaults to react-router's `<Outlet />`. */
  children?: ReactNode;
}

export function LayoutShell({
  routeId,
  fallbackMode,
  onSignOut,
  noRole = false,
  fullHeight = false,
  children,
}: LayoutShellProps): ReactElement {
  const role = useCurrentRole();
  const services = useOptionalAppServices();
  const realtimeHost = services?.realtimeHost;
  const tourStorage = services?.tourStorage ?? null;
  const match = useMatch('/projects/:projectId/*');
  const projectId = match?.params['projectId'] ?? null;
  const [projectName, setProjectName] = useState<string | null>(null);
  const chrome = useMemo(() => ({ setProjectName }), []);
  return (
    <ProjectChromeContext.Provider value={chrome}>
      <HelperBridgeProvider>
        <HelperDockProvider>
          <TourProvider enabled={!noRole && projectId !== null} storage={tourStorage}>
            <div
              className={fullHeight ? 'flex h-dvh flex-col' : undefined}
              data-shell-layout={fullHeight ? 'full-height' : 'page'}
            >
              <SkipLink />
              <Header
                variant={noRole ? 'noRole' : 'full'}
                role={role}
                projectId={projectId === null ? null : decodeURIComponent(projectId)}
                projectName={projectName}
                onSignOut={onSignOut}
              />
              {/* The Spín panel docks on the right and reserves its width here, so the page shrinks. */}
              <HelperDockBody className={fullHeight ? 'flex min-h-0 flex-1 flex-col' : undefined}>
                <NarrowNotice />
                <div className={fullHeight ? 'order-last' : undefined}>
                  <LabelBar authenticated fallbackMode={fallbackMode} />
                </div>
                <main
                  id="main"
                  tabIndex={-1}
                  className={`relative z-(--z-map-controls) ${fullHeight ? 'min-h-0 flex-1 overflow-auto' : ''}`}
                >
                  <RouteFocus routeId={routeId} />
                  {children ?? <Outlet />}
                </main>
              </HelperDockBody>
              <LiveRegion />
              {realtimeHost === undefined ? null : <RealtimeHostMount host={realtimeHost} />}
              {noRole || projectId === null ? null : (
                <HelperWidgetMount projectId={decodeURIComponent(projectId)} routeId={routeId} />
              )}
            </div>
          </TourProvider>
        </HelperDockProvider>
      </HelperBridgeProvider>
    </ProjectChromeContext.Provider>
  );
}
