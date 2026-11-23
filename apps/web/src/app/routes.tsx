// Routes (Requirements 2.4, 3.1, 17.13, 17.15, 18.1, 19.1). Every route goes through `RouteGuard`;
// the permission of each protected route comes from `ROUTE_PERMISSION_TABLE` and `ADMIN_ROUTE`.
// The four feature routes (task 16.1) go through RouteGuard and FeatureBoundary.
import type { Permission } from '@simtj/contracts';
import type { ReactElement, ReactNode } from 'react';
import { Navigate, Route, Routes, createRoutesFromElements, type RouteObject } from 'react-router';
import type { LabelBarProps } from '../shared/labels/LabelBar';
import { FeatureRoute } from './features/FeatureRoute';
import type { FeatureName } from './features/retryable-lazy';
import { ProjectScope } from './projects/ProjectScope';
import { UsersPage } from './admin/UsersPage';
import { CallbackPage } from './auth/CallbackPage';
import { SignedOutPage } from './auth/SignedOutPage';
import { SignInPage } from './auth/SignInPage';
import { RouteGuard } from './guard/RouteGuard';
import { ADMIN_ROUTE, ROUTE_PERMISSION_TABLE } from './guard/route-permissions';
import { LayoutShell } from './layout/LayoutShell';
import { PublicShell } from './layout/PublicShell';
import type { TitleRouteId } from './layout/RouteFocus';
import { LiveRunPage } from './live/LiveRunPage';
import { MembersPage } from './members/MembersPage';
import { AboutPage } from './pages/AboutPage';
import { NoRolePage } from './pages/NoRolePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProjectOverview } from './projects/ProjectOverview';
import { ProjectPicker } from './projects/ProjectPicker';
import { ReplayRoute } from './replay/ReplayRoute';
import { ProjectRunsPage } from './runs/ProjectRunsPage';

export interface AppRoutesProps {
  readonly fallbackMode: LabelBarProps['fallbackMode'];
  readonly onSignOut: () => void;
}

/** Map pages that fill the viewport; see `LayoutShell fullHeight`. */
const FULL_HEIGHT_FEATURES: ReadonlySet<string> = new Set(['editor', 'playback', 'live']);

function routeTree({ fallbackMode, onSignOut }: AppRoutesProps): ReactElement {
  const shell = (
    routeId: TitleRouteId,
    children: ReactNode,
    noRole = false,
    fullHeight = false,
  ): ReactElement => (
    <LayoutShell
      routeId={routeId}
      fallbackMode={fallbackMode}
      onSignOut={onSignOut}
      {...(noRole ? { noRole: true } : {})}
      {...(fullHeight ? { fullHeight: true } : {})}
    >
      {children}
    </LayoutShell>
  );

  const notFound = shell('notFound', <NotFoundPage />);
  const noRole = shell('noRole', <NoRolePage />, true);

  const guarded = (
    routeId: TitleRouteId,
    children: ReactNode,
    permission?: Permission,
    fullHeight = false,
  ): ReactElement => (
    <RouteGuard
      {...(permission === undefined ? {} : { permission })}
      notFound={notFound}
      noRole={noRole}
    >
      {shell(routeId, children, false, fullHeight)}
    </RouteGuard>
  );

  const publicRoute = (routeId: TitleRouteId, children: ReactNode, wide = false): ReactElement => (
    <RouteGuard notFound={notFound} noRole={noRole}>
      <PublicShell routeId={routeId} {...(wide ? { wide: true } : {})}>
        {children}
      </PublicShell>
    </RouteGuard>
  );

  const featureRoute = (
    routeId: 'editor' | 'playback' | 'comparison',
    feature: FeatureName,
  ): ReactElement => (
    <Route
      path={ROUTE_PERMISSION_TABLE[routeId].path}
      element={guarded(
        routeId,
        <ProjectScope>
          <FeatureRoute feature={feature} />
        </ProjectScope>,
        ROUTE_PERMISSION_TABLE[routeId].permission,
        FULL_HEIGHT_FEATURES.has(routeId),
      )}
    />
  );

  const replayRoute = (path: string): ReactElement => (
    <Route
      path={path}
      element={guarded(
        'playback',
        <ProjectScope>
          <ReplayRoute />
        </ProjectScope>,
        ROUTE_PERMISSION_TABLE.playback.permission,
        FULL_HEIGHT_FEATURES.has('playback'),
      )}
    />
  );
  return (
    <>
      <Route path="/sign-in" element={publicRoute('signIn', <SignInPage />)} />
      <Route path="/auth/callback" element={publicRoute('callback', <CallbackPage />)} />
      <Route path="/signed-out" element={publicRoute('signedOut', <SignedOutPage />)} />
      <Route path="/about" element={publicRoute('about', <AboutPage />, true)} />
      <Route path="/" element={<Navigate to="/projects" replace />} />
      <Route path="/projects" element={guarded('projects', <ProjectPicker />)} />
      <Route
        path={ROUTE_PERMISSION_TABLE.overview.path}
        element={guarded(
          'overview',
          <ProjectScope>
            <ProjectOverview />
          </ProjectScope>,
          ROUTE_PERMISSION_TABLE.overview.permission,
        )}
      />
      {featureRoute('editor', 'editor')}
      {/* The replay page (3D by default, `?view=2d` for Replay 2D). The realtime panel's "Open
          replay" link and the benchmark (`/replay`) both land on it. */}
      {replayRoute(ROUTE_PERMISSION_TABLE.playback.path)}
      {replayRoute('/projects/:projectId/replay')}
      <Route
        path={ROUTE_PERMISSION_TABLE.live.path}
        element={guarded(
          'live',
          <ProjectScope>
            <LiveRunPage />
          </ProjectScope>,
          ROUTE_PERMISSION_TABLE.live.permission,
          FULL_HEIGHT_FEATURES.has('live'),
        )}
      />
      <Route
        path={ROUTE_PERMISSION_TABLE.runs.path}
        element={guarded(
          'runs',
          <ProjectScope>
            <ProjectRunsPage />
          </ProjectScope>,
          ROUTE_PERMISSION_TABLE.runs.permission,
        )}
      />
      {featureRoute('comparison', 'comparison')}
      {/* G-03 interim: the feature's nested routes need the splat mount. The Compare tab still
          links to the legacy `/comparison` path, where the feature shows its list. */}
      <Route
        path="/projects/:projectId/comparisons/*"
        element={guarded(
          'comparison',
          <ProjectScope>
            <FeatureRoute feature="comparison" />
          </ProjectScope>,
          ROUTE_PERMISSION_TABLE.comparison.permission,
        )}
      />
      <Route
        path={ROUTE_PERMISSION_TABLE.members.path}
        element={guarded(
          'members',
          <ProjectScope>
            <MembersPage />
          </ProjectScope>,
          ROUTE_PERMISSION_TABLE.members.permission,
        )}
      />
      <Route
        path={ADMIN_ROUTE.path}
        element={guarded('adminUsers', <UsersPage />, ADMIN_ROUTE.permission)}
      />
      <Route path="*" element={guarded('notFound', <NotFoundPage />)} />
    </>
  );
}

/** Route objects for a data router (`createBrowserRouter`), so features can use `useBlocker`. */
export function createAppRoutes(props: AppRoutesProps): RouteObject[] {
  return createRoutesFromElements(routeTree(props));
}

/** The same tree as descendant `<Routes>`; kept for `renderScreen` and tests. */
export function AppRoutes(props: AppRoutesProps): ReactElement {
  return <Routes>{routeTree(props)}</Routes>;
}
