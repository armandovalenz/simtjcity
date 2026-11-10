// RealtimeHostMount (Requirement 20.1): renders nothing; on every location, session or role change
// it hands the decided target to the Realtime_Host.
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useCan, useSessionClaims } from '../session/permission-check';
import { activeRunFromLocation } from './active-run-id';
import { decideRealtimeTarget, type RealtimeHost } from './realtime-host';

// The mount never calls `host.dispose()`. `dispose()` is terminal (the host ignores every later
// `sync`), and the Layout_Shell is not one long-lived instance: `routes.tsx` builds a shell per
// route, and the public, no-role and not-found variants sit at other tree positions, so the shell
// remounts on benign navigation or a role change. Disposing on that unmount would silently turn
// realtime off for the rest of the page's life. The controller is stopped by `sync(null)`, which
// sign-out, `endSession` and a role change run before the bus reset (20.7).
export function RealtimeHostMount(props: { readonly host: RealtimeHost }): null {
  const { host } = props;
  const { pathname, search } = useLocation();
  const liveAllowed = useCan('run.viewLive');
  const claims = useSessionClaims();
  const sessionActive = claims !== null;
  const role = claims?.role ?? null;
  useEffect(() => {
    void host.sync(
      decideRealtimeTarget({
        activeRun: activeRunFromLocation(pathname, search),
        liveAllowed,
        sessionActive,
      }),
    );
  }, [host, pathname, search, liveAllowed, sessionActive, role]);
  return null;
}
