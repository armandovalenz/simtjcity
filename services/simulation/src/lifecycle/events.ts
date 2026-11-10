// Stage and completed event builders and `publishSafely` (Requirements 4.1, 4.3-4.7).
// Every field comes from a typed value: no free text from a request, a tool or an
// exception reaches an event. A publish failure is logged and never changes run status.
import {
  MAX_MQTT_PAYLOAD_BYTES,
  parseContract,
  type FailureCategory,
  type RunEvent,
  type RunStatus,
  type TerminalRunStatus,
} from '@simtj/contracts';
import type { EventPublisherPort } from '../ports/event-publisher.js';
import type { Logger } from '../ports/logger.js';
import { eventId, eventSequence } from './sequence.js';

/** Counter of the `run.completed` event: just after the terminal `run.stage` (counter 0). */
export const COMPLETED_EVENT_COUNTER = 1;

export interface StageEventInput {
  readonly runId: string;
  readonly correlationId: string;
  readonly fromStatus: RunStatus;
  readonly toStatus: RunStatus;
  readonly occurredAt: string;
}

export interface CompletedEventInput {
  readonly runId: string;
  readonly correlationId: string;
  readonly status: TerminalRunStatus;
  readonly occurredAt: string;
  /** Only for SUCCEEDED. */
  readonly resultManifestS3Key?: string;
  /** Only for FAILED. */
  readonly failureCategory?: FailureCategory;
}

function validated(candidate: unknown): RunEvent {
  const parsed = parseContract('RunEvent', candidate);
  // A builder defect, not a user error: the message carries no input values.
  if (!parsed.ok) throw new TypeError('run event builder produced an invalid event');
  if (Buffer.byteLength(JSON.stringify(parsed.value), 'utf8') > MAX_MQTT_PAYLOAD_BYTES) {
    throw new RangeError('run event exceeds the MQTT payload bound');
  }
  return parsed.value;
}

/** `run.stage` into `toStatus`: counter 0 of the target stage. */
export function buildStageEvent(input: StageEventInput): RunEvent {
  const sequence = eventSequence(input.toStatus, 0);
  return validated({
    schemaVersion: '1.0.0',
    type: 'run.stage',
    eventId: eventId(input.runId, sequence),
    runId: input.runId,
    sequence,
    occurredAt: input.occurredAt,
    correlationId: input.correlationId,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
  });
}

/** `run.completed`: counter 1 of the terminal stage, so it follows the terminal `run.stage`. */
export function buildCompletedEvent(input: CompletedEventInput): RunEvent {
  const sequence = eventSequence(input.status, COMPLETED_EVENT_COUNTER);
  return validated({
    schemaVersion: '1.0.0',
    type: 'run.completed',
    eventId: eventId(input.runId, sequence),
    runId: input.runId,
    sequence,
    occurredAt: input.occurredAt,
    correlationId: input.correlationId,
    status: input.status,
    ...(input.status === 'SUCCEEDED' && input.resultManifestS3Key !== undefined
      ? { resultManifestS3Key: input.resultManifestS3Key }
      : {}),
    ...(input.status === 'FAILED' && input.failureCategory !== undefined
      ? { failureCategory: input.failureCategory }
      : {}),
  });
}

/**
 * Publishes one event. A rejection is logged with `runId` and `correlationId` and
 * swallowed: DynamoDB, not MQTT, decides run state (4.7). A retry passes the same event
 * object, and so the same `sequence` and `eventId` (4.4).
 */
export async function publishSafely(
  deps: { readonly events: EventPublisherPort; readonly log: Logger },
  event: RunEvent,
  scope: { readonly projectId: string },
): Promise<void> {
  try {
    await deps.events.publish(event, scope);
  } catch {
    deps.log.warn('EVENT_PUBLISH_FAILED', {
      runId: event.runId,
      correlationId: event.correlationId,
      outcome: 'publish_failed',
    });
  }
}
