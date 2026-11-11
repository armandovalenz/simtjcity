// Message gate (Requirement 2). Pure: size check, strict UTF-8 and JSON decode, contract parse,
// run and topic-kind check. `ids` only holds values that passed their own schema, so a log line
// never carries text from a malformed message.
import {
  ID_SCHEMAS,
  MAX_MQTT_PAYLOAD_BYTES,
  UuidSchema,
  parseContract,
  type RunEvent,
} from '@simtj/contracts';
import { topicKindFor, type TopicKind } from '@simtj/realtime/topics';

export type GateCategory =
  'EVENT_TOO_LARGE' | 'EVENT_INVALID' | 'EVENT_MISROUTED' | 'EVENT_SCHEMA_UNSUPPORTED';

export interface GateIds {
  eventId?: string;
  sequence?: number;
  correlationId?: string;
}

export type GateResult =
  { ok: true; event: RunEvent } | { ok: false; category: GateCategory; ids: GateIds };

export interface GateInput {
  kind: TopicKind;
  payload: Uint8Array;
  runId: string;
}

function safeIds(json: unknown): GateIds {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return {};
  const o = json as Record<string, unknown>;
  const ids: GateIds = {};
  const eventId = ID_SCHEMAS.ev.safeParse(o['eventId']);
  if (eventId.success) ids.eventId = eventId.data;
  const seq = o['sequence'];
  if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0) ids.sequence = seq;
  const corr = UuidSchema.safeParse(o['correlationId']);
  if (corr.success) ids.correlationId = corr.data;
  return ids;
}

export function gateMessage(i: GateInput): GateResult {
  if (i.payload.byteLength > MAX_MQTT_PAYLOAD_BYTES) {
    return { ok: false, category: 'EVENT_TOO_LARGE', ids: {} };
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(i.payload));
  } catch {
    return { ok: false, category: 'EVENT_INVALID', ids: {} };
  }
  const parsed = parseContract('RunEvent', json);
  if (!parsed.ok) {
    const category: GateCategory =
      parsed.issues.code === 'UNSUPPORTED_SCHEMA_VERSION'
        ? 'EVENT_SCHEMA_UNSUPPORTED'
        : 'EVENT_INVALID';
    return { ok: false, category, ids: safeIds(json) };
  }
  const event = parsed.value;
  if (event.runId !== i.runId || topicKindFor(event.type) !== i.kind) {
    return {
      ok: false,
      category: 'EVENT_MISROUTED',
      ids: { eventId: event.eventId, sequence: event.sequence, correlationId: event.correlationId },
    };
  }
  return { ok: true, event };
}
