// Entry of the `realtime` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and expects:
//   - a default export: the route component (props `FeatureEntryProps`);
//   - a named export `createRealtimeController` typed `RealtimeControllerFactory`
//     (app/features/pick-realtime-controller.ts rejects the module without it).
import type { ReactElement } from 'react';
import { RunStatusPanel } from './ui/RunStatusPanel';

/** Route component of the `realtime` Feature_Module: the Run_Status_Panel (task 11.4). */
export default function RealtimeFeature(props: {
  projectId: string;
  runId?: string;
}): ReactElement {
  return (
    <RunStatusPanel
      projectId={props.projectId}
      {...(props.runId === undefined ? {} : { runId: props.runId })}
    />
  );
}

export { createRealtimeController } from './client/controller';
export { useLiveVehiclePoints } from './live-points/useLiveVehiclePoints';
export type { LiveVehicleProperties, LiveVehiclePoints } from './live-points/live-points';
