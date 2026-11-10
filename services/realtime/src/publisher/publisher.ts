// Run_Event_Publisher (Requirement 8): validate, stale-guard, send with bounded retry, never throw.
import { randomUUID } from 'node:crypto';
import { type ErrorEnvelope } from '@simtj/contracts';
import { buildPublishFailureLogLine } from '../log.js';
import {
  envelope,
  partialFields,
  preparePublish,
  type PartialEventFields,
  type PublishTarget,
} from './prepare.js';
import { classifyTransportError, MAX_PUBLISH_RETRIES, publishRetryDelayMs } from './retry.js';

export interface IotMessage {
  topic: string;
  payload: Uint8Array;
  qos: 1;
  retain: false;
}
export interface IotDataPort {
  publish(m: IotMessage): Promise<void>;
}

export type PublishResult =
  { ok: true; topic: string; eventId: string } | { ok: false; error: ErrorEnvelope };

export interface RunEventPublisher {
  publish(event: unknown, target: PublishTarget): Promise<PublishResult>;
}

export interface PublisherDeps {
  transport: IotDataPort;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  clock: { nowMs(): number };
  log: (line: string) => void;
  newCorrelationId?: () => string;
  maxTrackedRuns?: number;
  /** Test-only: lowers the payload limit (default MAX_MQTT_PAYLOAD_BYTES). */
  maxPayloadBytes?: number;
}

export const DEFAULT_MAX_TRACKED_RUNS = 1000;

export function createRunEventPublisher(deps: PublisherDeps): RunEventPublisher {
  const newId = deps.newCorrelationId ?? ((): string => randomUUID());
  const maxTracked = deps.maxTrackedRuns ?? DEFAULT_MAX_TRACKED_RUNS;
  /** `runId:kind` → highest sequence sent. Map iteration order gives least-recently-used eviction. */
  const lastSent = new Map<string, number>();

  const touch = (key: string, sequence: number): void => {
    lastSent.delete(key);
    lastSent.set(key, sequence);
    while (lastSent.size > maxTracked) {
      const oldest = lastSent.keys().next();
      if (oldest.done === true) break;
      lastSent.delete(oldest.value);
    }
  };

  const fail = (
    startMs: number,
    partial: PartialEventFields,
    error: ErrorEnvelope,
    attempts: number,
  ): PublishResult => {
    try {
      deps.log(
        buildPublishFailureLogLine({
          event: 'publish.failed',
          ...partial,
          correlationId: error.correlationId,
          code: error.code,
          durationMs: Math.max(0, deps.clock.nowMs() - startMs),
          attempts,
        }),
      );
    } catch {
      // A failing logger must not turn a result into a throw (8.7).
    }
    return { ok: false, error };
  };

  return {
    async publish(event, target) {
      const startMs = deps.clock.nowMs();
      let partial: PartialEventFields = {};
      let correlationId = '';
      try {
        partial = partialFields(event);
        const prepared = preparePublish(event, target, newId, deps.maxPayloadBytes);
        if (!prepared.ok) return fail(startMs, partial, prepared.error, 0);
        correlationId = prepared.correlationId;
        const key = `${prepared.runId}:${prepared.kind}`;
        const last = lastSent.get(key);
        if (last !== undefined && prepared.sequence <= last) {
          return fail(startMs, partial, envelope('EVENT_SEQUENCE_STALE', correlationId), 0);
        }
        let attempts = 0;
        for (;;) {
          attempts += 1;
          try {
            await deps.transport.publish({
              topic: prepared.topic,
              payload: prepared.payload,
              qos: 1,
              retain: false,
            });
            touch(key, prepared.sequence);
            return { ok: true, topic: prepared.topic, eventId: prepared.eventId };
          } catch (e) {
            if (classifyTransportError(e) === 'NON_RETRYABLE') {
              return fail(startMs, partial, envelope('INTERNAL_ERROR', correlationId), attempts);
            }
            if (attempts > MAX_PUBLISH_RETRIES) {
              return fail(startMs, partial, envelope('PUBLISH_FAILED', correlationId), attempts);
            }
            await deps.sleep(publishRetryDelayMs((attempts - 1) as 0 | 1, deps.random));
          }
        }
      } catch {
        const id = correlationId === '' ? (partial.correlationId ?? safeId(newId)) : correlationId;
        return fail(startMs, partial, envelope('INTERNAL_ERROR', id), 0);
      }
    },
  };
}

function safeId(newId: () => string): string {
  try {
    return newId();
  } catch {
    return randomUUID();
  }
}
