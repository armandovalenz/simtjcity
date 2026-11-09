// Feature registry (Requirements 4.1, 4.2, 12.1; WS-16). The only file in src/app that reaches a
// Feature_Module, and only through import(), so each module lands in its own chunk.
import type { RealtimeControllerFactory } from '../../shared/realtime-host/realtime-host';
import { pickRealtimeController } from './pick-realtime-controller';
import { retryableLazy, type FeatureName, type RetryableLazy } from './retryable-lazy';

export const FEATURES: Readonly<Record<FeatureName, RetryableLazy>> = {
  editor: retryableLazy(() => import('../../features/editor')),
  playback: retryableLazy(() => import('../../features/playback')),
  realtime: retryableLazy(() => import('../../features/realtime')),
  comparison: retryableLazy(() => import('../../features/comparison')),
};

/** One dynamic import, the same `realtime` chunk the route uses. Rejects without the export. */
export const loadRealtimeController = (): Promise<RealtimeControllerFactory> =>
  import('../../features/realtime').then((m) => pickRealtimeController(m));
