// Entry of the `playback` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and expects a default
// export: the route component, with props `FeatureEntryProps` (`{ projectId, runId? }`). The Replay 2D
// parts are additive NAMED exports (design "Playback feature exports"); the shell composes them
// through a structural `ReplayParts` type and a dynamic `import()`, never a feature type.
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

export { ReplaySessionProvider } from './replay/ReplaySessionProvider';
export type { ReplaySessionProviderProps } from './replay/ReplaySessionProvider';
export { useReplaySession } from './replay/ReplaySessionProvider';
export type { ReplaySessionView } from './replay/replay-session';
export { PlaybackView3D } from './PlaybackView3D';
export { Replay2DLayer } from './layers2d/Replay2DLayer';
export { ReplaySelectionPanel } from './selection/ReplaySelection2D';
export { ReplayControls } from './replay/ReplayControls';
export { ReplayLegend } from './layers2d/ReplayLegend';
export { ReplayDisclosure } from './layers2d/ReplayDisclosure';
export { ReplayStatusChip } from './layers2d/ReplayStatusChip';
export { ViewModeSwitch } from './layers2d/ViewModeSwitch';
export type { ViewModeSwitchProps } from './layers2d/ViewModeSwitch';
