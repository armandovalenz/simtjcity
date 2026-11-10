// LABELLED FAKE. Records publishes in memory; never a real IoT Core delivery. Used by tests and by
// simulation-lifecycle's Local_Runner_Mode.
import type { IotDataPort, IotMessage } from './publisher.js';

export interface MemoryTransport extends IotDataPort {
  readonly isFake: true;
  readonly calls: readonly IotMessage[];
}

export function createMemoryTransport(): MemoryTransport {
  const calls: IotMessage[] = [];
  return {
    isFake: true,
    calls,
    publish(m) {
      calls.push(m);
      return Promise.resolve();
    },
  };
}
