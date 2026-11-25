// PlaybackView: the routed 3D composition kept for the current route (`PlaybackFeature`): WebGL2
// first, then the run from the URL and `map.view` (15.1, 15.2, PB-14), then the Replay_Session and
// the 3D view. The session behind it is the same one the Replay 2D parts use.
import { useLayoutEffect, useMemo, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import type { Role } from '@simtj/contracts';
import { useBusState } from '../../shared';
import { getEventBus } from '../../shared/events/use-bus';
import type { PlaybackDeps } from './deps';
import { detectWebGL2 } from './fallback/detect-webgl';
import { NoWebGL, PlaybackView3D } from './PlaybackView3D';
import { ReplaySessionProvider } from './replay/ReplaySessionProvider';
import { applyRouteRun, resolveRunId } from './session/route-run';

export interface PlaybackViewProps {
  projectId: string;
  role: Role | null;
  deps: PlaybackDeps;
}

/** Entry: WebGL2 first (11.1); without it no Map_Provider is mounted (11.2). */
export default function PlaybackView(props: PlaybackViewProps): ReactElement {
  const webgl = useMemo(() => detectWebGL2(), []);
  if (!webgl) return <NoWebGL projectId={props.projectId} />;
  return <RoutedPlayback {...props} />;
}

/** Resolves the run (15.1, 15.2, PB-14); the session remounts when the run changes. */
function RoutedPlayback({ projectId, role, deps }: PlaybackViewProps): ReactElement {
  const [search, setSearch] = useSearchParams();
  const mapView = useBusState('map.view');
  const resolved = resolveRunId(search, mapView);
  // A layout effect of this parent runs before the passive effect of the child that issues
  // `GET /runs/{runId}`, so `map.view.runId` is written before any request (15.1).
  useLayoutEffect(() => {
    applyRouteRun(resolved, getEventBus(), {
      replaceSearchRunId: (value) => {
        setSearch(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.set('runId', value);
            return next;
          },
          { replace: true },
        );
      },
    });
    // `resolved` is derived from these two primitives.
  }, [resolved.runId, resolved.source, setSearch]);
  return (
    <ReplaySessionProvider projectId={projectId} runId={resolved.runId} role={role} deps={deps}>
      <PlaybackView3D />
    </ReplaySessionProvider>
  );
}
