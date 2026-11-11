// EventPublisherPort over the @simtj/realtime Run_Event_Publisher. The publisher never throws and
// returns a result; a failed result is turned into a rejection so `publishSafely` logs it. The
// run status, which DynamoDB owns, is unaffected either way (4.7).
import { createRunEventPublisher, type IotDataPort } from '@simtj/realtime';
import type { RunEvent } from '@simtj/contracts';
import type { EventPublisherPort } from '../ports/event-publisher.js';

export interface RealtimeEventPublisherOptions {
  readonly transport: IotDataPort;
  /** The deployment environment name used in topics (ENVIRONMENT). */
  readonly env: string;
  readonly log?: (line: string) => void;
}

export function createRealtimeEventPublisher(
  options: RealtimeEventPublisherOptions,
): EventPublisherPort {
  const publisher = createRunEventPublisher({
    transport: options.transport,
    sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
    clock: { nowMs: () => Date.now() },
    log:
      options.log ??
      ((line) => {
        console.error(line);
      }),
  });
  return {
    async publish(event: RunEvent, scope: { projectId: string }): Promise<void> {
      const result = await publisher.publish(event, {
        env: options.env,
        projectId: scope.projectId,
      });
      if (!result.ok) throw new Error(`run event not published: ${result.error.code}`);
    },
  };
}
