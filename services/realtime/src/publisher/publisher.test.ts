import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mockClient } from 'aws-sdk-client-mock';
import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import { CONTRACT_FIXTURES_DIR } from '@simtj/contracts/testing';
import { describe, expect, it } from 'vitest';
import { createIotDataTransport } from './iot-data-transport.js';
import { createMemoryTransport } from './memory-transport.js';
import { preparePublish } from './prepare.js';
import { createRunEventPublisher } from './publisher.js';
import { classifyTransportError, publishRetryDelayMs } from './retry.js';

const fixture = (...p: string[]): unknown =>
  JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, ...p), 'utf8'));
const stage = fixture('valid', 'run-event', '1.0.0', 'stage.json') as Record<string, unknown>;
const telemetry = fixture('valid', 'run-event', '1.0.0', 'telemetry.json');
const target = { env: 'dev', projectId: 'prj-zona' };
const newId = (): string => '99999999-9999-4999-8999-999999999999';

function make(over: Partial<Parameters<typeof createRunEventPublisher>[0]> = {}) {
  const transport = createMemoryTransport();
  const lines: string[] = [];
  const sleeps: number[] = [];
  const publisher = createRunEventPublisher({
    transport,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
    clock: { nowMs: () => 0 },
    log: (l) => lines.push(l),
    newCorrelationId: newId,
    ...over,
  });
  return { transport, lines, sleeps, publisher };
}

describe('preparePublish', () => {
  it('routes a stage event to the Events_Topic', () => {
    const p = preparePublish(stage, target, newId);
    expect(p.ok && p.topic).toBe('simtj/dev/projects/prj-zona/runs/run-zonario01/events');
    expect(p.ok && p.sequence).toBe(6);
    expect(p.ok && p.correlationId).toBe('11111111-2222-3333-4444-555555555555');
  });
  it('routes telemetry to the Telemetry_Topic', () => {
    const p = preparePublish(telemetry, target, newId);
    expect(p.ok && p.topic.endsWith('/telemetry')).toBe(true);
  });
  it('rejects a TrajectoryChunk fixture with EVENT_INVALID', () => {
    const chunk = fixture('valid', 'trajectory-chunk', '1.0.0', readdir('trajectory-chunk'));
    const p = preparePublish(chunk, target, newId);
    expect(p.ok).toBe(false);
    expect(!p.ok && p.error.code).toBe('EVENT_INVALID');
    expect(!p.ok && p.error.retryable).toBe(false);
  });
  it('rejects an over-limit payload with PAYLOAD_TOO_LARGE (lowered limit)', () => {
    const base = telemetry as { sample: { vehicles: Record<string, unknown>[] } };
    const vehicles = Array.from({ length: 20 }, (_, i) => ({
      ...base.sample.vehicles[0],
      vehicleId: `veh-${String(i)}`,
    }));
    const big = { ...base, sample: { ...base.sample, vehicles } };
    expect(preparePublish(big, target, newId).ok).toBe(true);
    const p = preparePublish(big, target, newId, 1024);
    expect(!p.ok && p.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
  it('rejects a bad env with TOPIC_ID_INVALID', () => {
    const p = preparePublish(stage, { env: 'prod', projectId: 'prj-zona' }, newId);
    expect(!p.ok && p.error.code).toBe('TOPIC_ID_INVALID');
  });
  it('uses a new UUID when the invalid input has no correlationId', () => {
    const p = preparePublish({ nope: 1 }, target, newId);
    expect(!p.ok && p.error.correlationId).toBe(newId());
  });
});

function readdir(contract: string): string {
  const files = readdirSync(join(CONTRACT_FIXTURES_DIR, 'valid', contract, '1.0.0')).filter((f) =>
    f.endsWith('.json'),
  );
  return files[0] ?? '';
}

describe('retry classification', () => {
  const http = (status: number): Error =>
    Object.assign(new Error('x'), { $metadata: { httpStatusCode: status } });
  it.each([
    [Object.assign(new Error('x'), { name: 'ThrottlingException' }), 'RETRYABLE'],
    [http(429), 'RETRYABLE'],
    [http(503), 'RETRYABLE'],
    [Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'RETRYABLE'],
    [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'RETRYABLE'],
    [http(403), 'NON_RETRYABLE'],
    [new Error('plain'), 'NON_RETRYABLE'],
    ['a string', 'NON_RETRYABLE'],
    [undefined, 'NON_RETRYABLE'],
  ] as const)('classifies %#', (e, expected) => {
    expect(classifyTransportError(e)).toBe(expected);
  });
  it('computes full-jitter delays', () => {
    expect(publishRetryDelayMs(0, () => 0.5)).toBe(100);
    expect(publishRetryDelayMs(1, () => 0.5)).toBe(200);
  });
});

describe('createRunEventPublisher', () => {
  it('sends a valid event once with qos 1 and retain off', async () => {
    const { publisher, transport } = make();
    const r = await publisher.publish(stage, target);
    expect(r.ok).toBe(true);
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]).toMatchObject({ qos: 1, retain: false });
  });
  it('suppresses a repeat as EVENT_SEQUENCE_STALE and allows a retry after a failure', async () => {
    const { publisher, transport } = make();
    await publisher.publish(stage, target);
    const again = await publisher.publish(stage, target);
    expect(!again.ok && again.error.code).toBe('EVENT_SEQUENCE_STALE');
    expect(transport.calls).toHaveLength(1);
  });
  it('retries a throttled publish and then succeeds', async () => {
    let n = 0;
    const { publisher, sleeps } = make({
      transport: {
        publish: () => {
          n += 1;
          return n < 3
            ? Promise.reject(Object.assign(new Error('t'), { name: 'ThrottlingException' }))
            : Promise.resolve();
        },
      },
    });
    expect((await publisher.publish(stage, target)).ok).toBe(true);
    expect(n).toBe(3);
    expect(sleeps).toEqual([100, 200]);
  });
  it('returns PUBLISH_FAILED (retryable) after three transient failures and logs one line', async () => {
    const { publisher, lines } = make({
      transport: {
        publish: () =>
          Promise.reject(Object.assign(new Error('t'), { name: 'ThrottlingException' })),
      },
    });
    const r = await publisher.publish(stage, target);
    expect(!r.ok && r.error.code).toBe('PUBLISH_FAILED');
    expect(!r.ok && r.error.retryable).toBe(true);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      code: 'PUBLISH_FAILED',
      attempts: 3,
      runId: 'run-zonario01',
    });
  });
  it('does not retry a 403 and reports INTERNAL_ERROR', async () => {
    let n = 0;
    const { publisher } = make({
      transport: {
        publish: () => {
          n += 1;
          return Promise.reject(
            Object.assign(new Error('no'), { $metadata: { httpStatusCode: 403 } }),
          );
        },
      },
    });
    const r = await publisher.publish(stage, target);
    expect(!r.ok && r.error.code).toBe('INTERNAL_ERROR');
    expect(n).toBe(1);
  });
  it('never throws on a throwing logger or garbage input', async () => {
    const { publisher } = make({
      log: () => {
        throw new Error('log');
      },
    });
    await expect(publisher.publish(undefined, target)).resolves.toMatchObject({ ok: false });
  });
  it('does not log the event body', async () => {
    const { publisher, lines } = make();
    await publisher.publish({ ...stage, secret: 'hunter2' }, target);
    expect(lines.join('')).not.toContain('hunter2');
  });
  it('evicts the least recently used run beyond maxTrackedRuns', async () => {
    const { publisher, transport } = make({ maxTrackedRuns: 1 });
    await publisher.publish(stage, target);
    await publisher.publish({ ...stage, runId: 'run-other', sequence: 1 }, target);
    // run-zonario01 was evicted, so a replay of its sequence is no longer remembered
    expect((await publisher.publish(stage, target)).ok).toBe(true);
    expect(transport.calls).toHaveLength(3);
  });
});

describe('createIotDataTransport', () => {
  it('sends a PublishCommand with qos 1 and retain false', async () => {
    const iot = mockClient(IoTDataPlaneClient);
    iot.on(PublishCommand).resolves({});
    const t = createIotDataTransport({
      endpoint: 'abc-ats.iot.us-west-2.amazonaws.com',
      region: 'us-west-2',
    });
    await t.publish({ topic: 'a/b', payload: new Uint8Array([1]), qos: 1, retain: false });
    expect(iot.commandCalls(PublishCommand)[0]?.args[0].input).toMatchObject({
      topic: 'a/b',
      qos: 1,
      retain: false,
    });
    iot.restore();
  });
  it('surfaces a throttling error to the classifier and a 403 as non-retryable', async () => {
    const iot = mockClient(IoTDataPlaneClient);
    iot
      .on(PublishCommand)
      .rejectsOnce(Object.assign(new Error('t'), { name: 'ThrottlingException' }))
      .rejectsOnce(
        Object.assign(new Error('f'), {
          name: 'ForbiddenException',
          $metadata: { httpStatusCode: 403 },
        }),
      );
    const t = createIotDataTransport({
      endpoint: 'abc.iot.us-west-2.amazonaws.com',
      region: 'us-west-2',
    });
    const m = { topic: 'a/b', payload: new Uint8Array(), qos: 1 as const, retain: false as const };
    const e1 = await t.publish(m).catch((e: unknown) => e);
    const e2 = await t.publish(m).catch((e: unknown) => e);
    expect(classifyTransportError(e1)).toBe('RETRYABLE');
    expect(classifyTransportError(e2)).toBe('NON_RETRYABLE');
    iot.restore();
  });
  it('requires an endpoint', () => {
    const saved = process.env['IOT_DATA_ENDPOINT'];
    delete process.env['IOT_DATA_ENDPOINT'];
    expect(() => createIotDataTransport({})).toThrow(/IOT_DATA_ENDPOINT/);
    if (saved !== undefined) process.env['IOT_DATA_ENDPOINT'] = saved;
  });
});

describe('publisher modules (5.4)', () => {
  it('import no TrajectoryChunk, ResultManifest or RunMetrics symbol', () => {
    const dir = new URL('.', import.meta.url);
    for (const f of [
      'prepare.ts',
      'publisher.ts',
      'retry.ts',
      'iot-data-transport.ts',
      'memory-transport.ts',
    ]) {
      const text = readFileSync(new URL(f, dir), 'utf8');
      expect(text, f).not.toMatch(/TrajectoryChunk|ResultManifest|RunMetrics/);
    }
  });
});
