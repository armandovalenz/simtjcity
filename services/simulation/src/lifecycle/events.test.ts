import {
  ID_PATTERNS,
  MAX_MQTT_PAYLOAD_BYTES,
  MAX_S3_KEY_LENGTH,
  RUN_STATUSES,
  RUN_TRANSITIONS,
  isNewerEvent,
  parseContract,
  type RunStatus,
  FAILURE_CATEGORIES,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CORRELATION_ID, RecordingLogger, RecordingPublisher } from '../../test/fakes.js';
import { buildCompletedEvent, buildStageEvent, publishSafely } from './events.js';
import {
  LIFECYCLE_RANK,
  SEQUENCE_STAGE_STRIDE,
  STAGE_OWNER,
  eventId,
  eventSequence,
} from './sequence.js';

const AT = '2026-01-01T00:00:00.000Z';

describe('eventSequence', () => {
  it('is rank times the stride plus the counter', () => {
    expect(eventSequence('CREATED', 0)).toBe(0);
    expect(eventSequence('RUNNING', 7)).toBe(4 * SEQUENCE_STAGE_STRIDE + 7);
    expect(eventSequence('FAILED', 1)).toBe(6 * SEQUENCE_STAGE_STRIDE + 1);
  });

  it('rejects a counter outside the stage stride', () => {
    expect(() => eventSequence('RUNNING', SEQUENCE_STAGE_STRIDE)).toThrow(RangeError);
    expect(() => eventSequence('RUNNING', -1)).toThrow(RangeError);
    expect(() => eventSequence('RUNNING', 1.5)).toThrow(RangeError);
  });

  it('gives every status an owner and uses the shared rank', () => {
    for (const status of RUN_STATUSES) {
      expect(STAGE_OWNER[status]).toBeDefined();
      expect(LIFECYCLE_RANK[status]).toBeGreaterThanOrEqual(0);
    }
  });

  it('eventId fits the ev- pattern and is stable', () => {
    const id = eventId('run-abc', 4_000_001);
    expect(id).toMatch(ID_PATTERNS.ev);
    expect(id).toHaveLength(35);
    expect(eventId('run-abc', 4_000_001)).toBe(id);
    expect(eventId('run-abc', 4_000_002)).not.toBe(id);
  });
});

describe('event builders', () => {
  it('builds a run.stage event on counter 0 of the target stage', () => {
    const event = buildStageEvent({
      runId: 'run-abc',
      correlationId: CORRELATION_ID,
      fromStatus: 'QUEUED',
      toStatus: 'PREPARING',
      occurredAt: AT,
    });
    expect(event).toEqual({
      schemaVersion: '1.0.0',
      type: 'run.stage',
      eventId: eventId('run-abc', 3_000_000),
      runId: 'run-abc',
      sequence: 3_000_000,
      occurredAt: AT,
      correlationId: CORRELATION_ID,
      fromStatus: 'QUEUED',
      toStatus: 'PREPARING',
    });
  });

  it('rejects a stage event for a pair outside the lifecycle table', () => {
    expect(() =>
      buildStageEvent({
        runId: 'run-abc',
        correlationId: CORRELATION_ID,
        fromStatus: 'SUCCEEDED',
        toStatus: 'FAILED',
        occurredAt: AT,
      }),
    ).toThrow(TypeError);
  });

  it('run.completed carries the manifest key only for SUCCEEDED and the category only for FAILED', () => {
    const ok = buildCompletedEvent({
      runId: 'run-abc',
      correlationId: CORRELATION_ID,
      status: 'SUCCEEDED',
      occurredAt: AT,
      resultManifestS3Key: 'projects/prj-a/runs/run-abc/outputs/manifest.json',
      failureCategory: 'SUMO_ERROR',
    });
    expect(ok).toMatchObject({
      resultManifestS3Key: 'projects/prj-a/runs/run-abc/outputs/manifest.json',
    });
    expect(ok).not.toHaveProperty('failureCategory');
    const failed = buildCompletedEvent({
      runId: 'run-abc',
      correlationId: CORRELATION_ID,
      status: 'FAILED',
      occurredAt: AT,
      failureCategory: 'TIMEOUT',
    });
    expect(failed).toMatchObject({ failureCategory: 'TIMEOUT' });
    expect(failed).not.toHaveProperty('resultManifestS3Key');
    expect(() =>
      buildCompletedEvent({
        runId: 'run-abc',
        correlationId: CORRELATION_ID,
        status: 'SUCCEEDED',
        occurredAt: AT,
      }),
    ).toThrow(TypeError);
  });

  it('a retried publish reuses the event, with the same sequence and eventId', async () => {
    const publisher = new RecordingPublisher();
    const log = new RecordingLogger();
    const event = buildStageEvent({
      runId: 'run-abc',
      correlationId: CORRELATION_ID,
      fromStatus: 'CREATED',
      toStatus: 'VALIDATING',
      occurredAt: AT,
    });
    publisher.failWith = new Error('boom https://x.example/?X-Amz-Signature=abc');
    await publishSafely({ events: publisher, log }, event, { projectId: 'prj-a' });
    expect(log.calls).toEqual([
      {
        level: 'warn',
        event: 'EVENT_PUBLISH_FAILED',
        fields: { runId: 'run-abc', correlationId: CORRELATION_ID, outcome: 'publish_failed' },
      },
    ]);
    publisher.failWith = undefined;
    await publishSafely({ events: publisher, log }, event, { projectId: 'prj-a' });
    expect(publisher.events).toHaveLength(1);
    expect(publisher.events[0]?.event).toBe(event);
  });
});

const runIdArb = fc.stringMatching(/^run-[a-z0-9][a-z0-9-]{0,47}$/);
const uuidArb = fc.uuid();
const tsArb = fc
  .date({
    min: new Date('2020-01-01T00:00:00Z'),
    max: new Date('2100-01-01T00:00:00Z'),
    noInvalidDate: true,
  })
  .map((d) => d.toISOString());

/** A random walk in RUN_TRANSITIONS from CREATED to a terminal status. */
const pathArb = fc.array(fc.nat(100), { minLength: 1, maxLength: 12 }).map((picks) => {
  const path: RunStatus[] = ['CREATED'];
  for (const pick of picks) {
    const current = path[path.length - 1] as RunStatus;
    const next = RUN_TRANSITIONS.filter(([from]) => from === current).map(([, to]) => to);
    if (next.length === 0) break;
    path.push(next[pick % next.length] as RunStatus);
  }
  while (!['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(path[path.length - 1] as string)) {
    const current = path[path.length - 1] as RunStatus;
    path.push(RUN_TRANSITIONS.find(([from]) => from === current)?.[1] as RunStatus);
  }
  return path;
});

describe('Feature: simulation-lifecycle', () => {
  it('property 15: Event sequences increase across both publishers (TypeScript) (Validates: Requirements 4.4)', () => {
    fc.assert(
      fc.property(
        runIdArb,
        uuidArb,
        pathArb,
        fc.array(fc.nat(50), { minLength: 5, maxLength: 5 }),
        (runId, correlationId, path, warnings) => {
          const emitted: { sequence: number; eventId: string }[] = [];
          const push = (sequence: number): void => {
            emitted.push({ sequence, eventId: eventId(runId, sequence) });
          };
          path.forEach((status, index) => {
            if (index === 0) return;
            const stage = buildStageEvent({
              runId,
              correlationId,
              fromStatus: path[index - 1] as RunStatus,
              toStatus: status,
              occurredAt: '2026-01-01T00:00:00.000Z',
            });
            push(stage.sequence);
            // Retry: the same inputs give the same sequence and eventId.
            const again = buildStageEvent({
              runId,
              correlationId,
              fromStatus: path[index - 1] as RunStatus,
              toStatus: status,
              occurredAt: '2026-01-01T00:00:00.000Z',
            });
            expect(again.sequence).toBe(stage.sequence);
            expect(again.eventId).toBe(stage.eventId);
            // Warnings, progress and telemetry of the sumo task: one counter per stage.
            if (status === 'PREPARING' || status === 'RUNNING') {
              const count = warnings[status === 'PREPARING' ? 0 : 1] as number;
              for (let counter = 1; counter <= count; counter++)
                push(eventSequence(status, counter));
            }
          });
          const terminal = path[path.length - 1] as 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
          const completed = buildCompletedEvent({
            runId,
            correlationId,
            status: terminal,
            occurredAt: '2026-01-01T00:00:00.000Z',
            ...(terminal === 'SUCCEEDED'
              ? { resultManifestS3Key: 'projects/prj-a/runs/r/outputs/manifest.json' }
              : {}),
            ...(terminal === 'FAILED' ? { failureCategory: 'SUMO_ERROR' } : {}),
          });
          push(completed.sequence);
          for (let k = 1; k < emitted.length; k++) {
            expect((emitted[k] as { sequence: number }).sequence).toBeGreaterThan(
              (emitted[k - 1] as { sequence: number }).sequence,
            );
          }
          // The terminal events hold the two highest values.
          const sorted = emitted.map((e) => e.sequence).sort((a, b) => b - a);
          expect(sorted.slice(0, 2).sort((a, b) => a - b)).toEqual([
            eventSequence(terminal, 0),
            eventSequence(terminal, 1),
          ]);
          expect(new Set(emitted.map((e) => e.eventId)).size).toBe(emitted.length);
          expect(isNewerEvent(emitted[0]?.sequence ?? null, completed)).toBe(true);
        },
      ),
    );
  });

  it('property 16: Published events are valid, bounded and clean (TypeScript) (Validates: Requirements 4.3, 4.5, 4.6)', () => {
    const keyArb = fc
      .string({
        unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_/.'.split('')),
        minLength: 1,
        maxLength: MAX_S3_KEY_LENGTH,
      })
      .filter((key) => !key.includes('..'));
    fc.assert(
      fc.property(
        runIdArb,
        uuidArb,
        tsArb,
        keyArb,
        fc.constantFrom(...FAILURE_CATEGORIES.filter((c) => c !== 'CANCELLED')),
        fc.constantFrom(...RUN_TRANSITIONS),
        fc.constantFrom('SUCCEEDED', 'FAILED', 'CANCELLED' as const),
        (runId, correlationId, occurredAt, key, category, [fromStatus, toStatus], terminal) => {
          const stage = buildStageEvent({ runId, correlationId, fromStatus, toStatus, occurredAt });
          const completed = buildCompletedEvent({
            runId,
            correlationId,
            status: terminal,
            occurredAt,
            resultManifestS3Key: key,
            failureCategory: category,
          });
          for (const event of [stage, completed]) {
            expect(parseContract('RunEvent', event).ok).toBe(true);
            const text = JSON.stringify(event);
            expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(MAX_MQTT_PAYLOAD_BYTES);
            expect(text).not.toMatch(/https?:\/\//i);
            expect(text).not.toMatch(/X-Amz-/i);
            expect(text).not.toMatch(/eyJ[\w-]*\.[\w-]+\.[\w-]*/);
            expect(text).not.toMatch(/simtj-[a-z0-9-]*artifacts/i);
          }
          expect('resultManifestS3Key' in completed).toBe(terminal === 'SUCCEEDED');
          expect('failureCategory' in completed).toBe(terminal === 'FAILED');
        },
      ),
    );
  });
});
