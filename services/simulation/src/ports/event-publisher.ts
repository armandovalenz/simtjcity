// EventPublisherPort: wraps the @simtj/realtime Run_Event_Publisher so lifecycle code
// does not depend on the IoT SDK. Publishing never decides run state (DynamoDB does).
import type { RunEvent } from '@simtj/contracts';

export interface EventPublisherPort {
  publish(event: RunEvent, scope: { projectId: string }): Promise<void>;
}
