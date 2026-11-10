// The runtime check of WS-16: the shell lands before `realtime-agent`'s `createRealtimeController`
// export does, so the loader rejects instead of starting something that is not a function.
import type { RealtimeControllerFactory } from '../../shared/realtime-host/realtime-host';

/** The shape this loader needs from the `realtime` entry module. */
export interface RealtimeControllerModule {
  readonly createRealtimeController?: unknown;
}

export function pickRealtimeController(
  module: RealtimeControllerModule,
): RealtimeControllerFactory {
  const factory = module.createRealtimeController;
  if (typeof factory !== 'function') {
    throw new Error('createRealtimeController is not exported by the realtime module');
  }
  return factory as RealtimeControllerFactory;
}
