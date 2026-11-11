// Entry of the `playback` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and expects a default
// export: the route component, with props `FeatureEntryProps` (`{ projectId, runId? }`). Playback
// exports nothing else, because the registry's controller check applies to `realtime` only.
import { useMemo, type ReactElement } from 'react';
import { useCurrentRole } from '../../shared';
import { createProductionDeps } from './deps';
import PlaybackView from './PlaybackView';

export default function PlaybackFeature(props: {
  projectId: string;
  runId?: string;
}): ReactElement {
  const role = useCurrentRole();
  // The route param `runId` belongs to `/runs/:runId/live`; playback reads `?runId=` (PB-1).
  const deps = useMemo(() => createProductionDeps(), []);
  return <PlaybackView projectId={props.projectId} role={role} deps={deps} />;
}
