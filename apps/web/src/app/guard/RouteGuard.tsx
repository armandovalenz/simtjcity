// Route_Guard (Requirements 3.1, 3.2, 3.4, 17.13, 17.15, 17.19, 17.21, 18.2, 19.2).
import type { Permission } from '@simtj/contracts';
import { useEffect, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { getSessionReader } from '../../shared/session/active-session';
import { RETURN_TO_KEY } from '../auth/auth-module';
import { decideRoute } from './route-decision';
import { PUBLIC_ROUTES, sanitizeReturnTarget } from './return-target';

export interface RouteGuardProps {
  /** The Route_Permission_Table entry. Omit for routes that need only a Current_Role. */
  permission?: Permission;
  /** The Not_Found_Page element, rendered for `notFound` (the real page is wired in task 15.19). */
  notFound: ReactNode;
  /** The No_Role_Page element, rendered for `noRole`. */
  noRole: ReactNode;
  /** True while the Auth_Module resolves a callback or a refresh. */
  resolving?: boolean;
  storage?: Pick<Storage, 'setItem'>;
  children?: ReactNode;
}

function RedirectToSignIn(props: { storage: Pick<Storage, 'setItem'> }): ReactElement {
  const location = useLocation();
  const navigate = useNavigate();
  const { storage } = props;
  const path = `${location.pathname}${location.search}${location.hash}`;
  useEffect(() => {
    storage.setItem(RETURN_TO_KEY, sanitizeReturnTarget(path, window.location.origin));
    void navigate('/sign-in', { replace: true });
  }, [navigate, path, storage]);
  return <></>;
}

function LoadingState(): ReactElement {
  const t = useT();
  return <p role="status">{t('common.loading')}</p>;
}

export function RouteGuard(props: RouteGuardProps): ReactElement {
  const reader = getSessionReader();
  const snapshot = useSyncExternalStore(reader.subscribe, reader.getSnapshot, reader.getSnapshot);
  const location = useLocation();

  // Public routes are reachable signed out (3.1).
  if (PUBLIC_ROUTES.includes(location.pathname)) return <>{props.children}</>;

  // Loading state with no protected content while the callback or a refresh resolves (3.4).
  if (props.resolving === true || snapshot.status === 'resolving') return <LoadingState />;

  if (snapshot.status === 'signedOut' || snapshot.claims === null) {
    return <RedirectToSignIn storage={props.storage ?? window.sessionStorage} />;
  }

  // The decision runs before any child mounts, and reads the role reactively (17.19, 17.21).
  const decision =
    props.permission === undefined
      ? snapshot.role === null
        ? 'noRole'
        : 'render'
      : decideRoute(snapshot.role, props.permission);
  if (decision === 'noRole') return <>{props.noRole}</>;
  if (decision === 'notFound') return <>{props.notFound}</>;
  return <>{props.children}</>;
}
