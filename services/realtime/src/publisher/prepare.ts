// preparePublish (Requirement 8): pure, identical in TypeScript and Python.
import {
  canonicalJson,
  MAX_MQTT_PAYLOAD_BYTES,
  parseContract,
  toErrorEnvelope,
  type ContractIssues,
  type ErrorCode,
  type ErrorEnvelope,
  type RunEvent,
} from '@simtj/contracts';
import { buildRunTopics, topicKindFor, TopicIdError, type TopicKind } from '../topics.js';

export interface PublishTarget {
  env: string;
  projectId: string;
}

export type Prepared =
  | {
      ok: true;
      topic: string;
      kind: TopicKind;
      runId: string;
      eventId: string;
      sequence: number;
      correlationId: string;
      type: RunEvent['type'];
      payload: Uint8Array;
    }
  | { ok: false; error: ErrorEnvelope; partial: PartialEventFields };

/** Fields of an event that may be logged even when the event is invalid (never the body). */
export interface PartialEventFields {
  runId?: string;
  eventId?: string;
  type?: string;
  sequence?: number;
  correlationId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

const MESSAGES: Readonly<Partial<Record<ErrorCode, string>>> = {
  EVENT_INVALID: 'The run event failed validation.',
  TOPIC_ID_INVALID: 'The project or environment cannot form a topic.',
  PAYLOAD_TOO_LARGE: 'The run event is larger than the MQTT payload limit.',
  EVENT_SEQUENCE_STALE: 'The event sequence is not newer than the last one sent.',
  PUBLISH_FAILED: 'The run event could not be delivered.',
  INTERNAL_ERROR: 'The run event could not be published.',
};

export function envelope(
  code: ErrorCode,
  correlationId: string,
  fieldErrors: ContractIssues['fieldErrors'] = [],
): ErrorEnvelope {
  return toErrorEnvelope({ code, fieldErrors }, correlationId, MESSAGES[code]);
}

/** Reads loggable fields from an arbitrary input without trusting its shape. */
export function partialFields(event: unknown): PartialEventFields {
  if (typeof event !== 'object' || event === null) return {};
  const e = event as Record<string, unknown>;
  const out: PartialEventFields = {};
  if (typeof e['runId'] === 'string' && SAFE_ID.test(e['runId'])) out.runId = e['runId'];
  if (typeof e['eventId'] === 'string' && SAFE_ID.test(e['eventId'])) out.eventId = e['eventId'];
  if (typeof e['type'] === 'string' && SAFE_ID.test(e['type'])) out.type = e['type'];
  if (typeof e['sequence'] === 'number' && Number.isSafeInteger(e['sequence'])) {
    out.sequence = e['sequence'];
  }
  if (typeof e['correlationId'] === 'string' && UUID.test(e['correlationId'])) {
    out.correlationId = e['correlationId'];
  }
  return out;
}

export function preparePublish(
  event: unknown,
  target: PublishTarget,
  newCorrelationId: () => string,
  maxPayloadBytes: number = MAX_MQTT_PAYLOAD_BYTES,
): Prepared {
  const partial = partialFields(event);
  const correlationId = partial.correlationId ?? newCorrelationId();
  const parsed = parseContract('RunEvent', event);
  if (!parsed.ok) {
    return {
      ok: false,
      partial,
      error: envelope('EVENT_INVALID', correlationId, parsed.issues.fieldErrors),
    };
  }
  const value = parsed.value;
  let topic: string;
  try {
    const topics = buildRunTopics(target.env, target.projectId, value.runId);
    topic = topics[topicKindFor(value.type)];
  } catch (e) {
    if (e instanceof TopicIdError) {
      return { ok: false, partial, error: envelope('TOPIC_ID_INVALID', correlationId) };
    }
    throw e;
  }
  const payload = new TextEncoder().encode(canonicalJson(value));
  if (payload.byteLength > maxPayloadBytes) {
    return { ok: false, partial, error: envelope('PAYLOAD_TOO_LARGE', correlationId) };
  }
  return {
    ok: true,
    topic,
    kind: topicKindFor(value.type),
    runId: value.runId,
    eventId: value.eventId,
    sequence: value.sequence,
    correlationId: value.correlationId,
    type: value.type,
    payload,
  };
}
