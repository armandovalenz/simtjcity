// Entry of the `realtime` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and expects:
//   - a default export: the route component (props `FeatureEntryProps`);
//   - a named export `createRealtimeController` typed `RealtimeControllerFactory`
//     (app/features/pick-realtime-controller.ts rejects the module without it).
import type { ReactElement } from 'react';
import { useT, type RealtimeControllerHandle } from '../../shared';

/**
 * PLACEHOLDER until the Run_Status_Panel lands (tasks 11+). It shows the plain "not connected"
 * status text and nothing that looks like run progress.
 */
export default function RealtimeFeature(): ReactElement {
  const t = useT();
  return (
    <div role="status">
      <p>{t('realtime.liveNotConnected')}</p>
    </div>
  );
}

/**
 * STAND-IN, NOT THE REAL CONTROLLER. The Realtime_Controller (mqtt.js connection, reducer, LIVE
 * label) is built after the services/realtime checkpoint. Until then this factory satisfies the
 * shell's export check and returns an inert handle: it never connects, never sets `LIVE`,
 * never writes to the bus.
 */
export function createRealtimeController(): RealtimeControllerHandle {
  return {
    start(): void {
      // Intentionally inert: no connection exists to start.
    },
    stop(): void {
      // Intentionally inert.
    },
  };
}
