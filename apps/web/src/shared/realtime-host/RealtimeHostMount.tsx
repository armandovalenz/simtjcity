// RealtimeHostMount (Requirement 20.1): renders nothing; on every location, session or role change
// it hands the decided target to the Realtime_Host.
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useCan, useSessionClaims } from '../session/permission-check';
import { activeRunFromLocation } from './active-run-id';
import { decideRealtimeTarget, type RealtimeHost } from './realtime-host';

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
