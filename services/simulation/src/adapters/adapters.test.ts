// Memory adapters (behaviour the handlers rely on) and the AWS adapters against SDK mocks.
// The AWS half proves request shapes and error mapping only; it is not a cloud run.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ECSClient, StopTaskCommand } from '@aws-sdk/client-ecs';
import { SFNClient, StartExecutionCommand, StopExecutionCommand } from '@aws-sdk/client-sfn';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { mockClient } from 'aws-sdk-client-mock';
import { describe, expect, it } from 'vitest';
import { AwsEcs } from './aws/ecs.js';
import { EmfMetrics } from './aws/metrics.js';
import { AwsObjectStore } from './aws/object-store.js';
import { AwsSfn, executionArnOf } from './aws/sfn.js';
import { AwsSsm } from './aws/ssm.js';
import { TestClock } from './memory/clock.js';
import { SequenceIdSource } from './memory/id-source.js';
import { MemoryObjectStore } from './memory/object-store.js';
import { MemorySfn } from './memory/sfn.js';
import { CallLog } from './memory/call-log.js';

const SM = 'arn:aws:states:us-west-2:000000000000:stateMachine:run';

describe('memory adapters', () => {
  it('MemoryObjectStore writes once, logs the write, and deletes', async () => {
    const log = new CallLog();
    const store = new MemoryObjectStore(new TestClock(), log);
    const body = new TextEncoder().encode('{}');
    expect(await store.putIfAbsent('k', body, 'application/json', { 'correlation-id': 'c' })).toBe(
      true,
    );
    expect(await store.putIfAbsent('k', body, 'application/json')).toBe(false);
    expect(store.objects.get('k')?.metadata).toEqual({ 'correlation-id': 'c' });
    expect(await store.get('k')).toEqual(body);
    await store.delete('k');
    expect(await store.get('k')).toBeUndefined();
    expect(log.entries.map((e) => e.kind)).toEqual(['s3.put', 's3.put', 's3.delete']);
  });

  it('MemoryObjectStore presigns with an expiry from the injected clock', async () => {
    const clock = new TestClock();
    const out = await new MemoryObjectStore(clock).presignGet('k', 900);
    expect(out.expiresAt).toBe(new Date(clock.nowMs() + 900_000).toISOString());
  });

  it('MemorySfn treats a repeated execution name as success with the same ARN', async () => {
    const sfn = new MemorySfn();
    const a = await sfn.startExecution({ name: 'run-1', input: '{}' });
    const b = await sfn.startExecution({ name: 'run-1', input: '{"x":1}' });
    expect(b.executionArn).toBe(a.executionArn);
    expect(sfn.executions.size).toBe(1);
    expect(sfn.log.ofKind('sfn.start').map((e) => e.created)).toEqual([true, false]);
  });

  it('SequenceIdSource yields distinct 26-character Crockford IDs', () => {
    const ids = new SequenceIdSource();
    const seen = new Set(Array.from({ length: 500 }, () => ids.ulid()));
    expect(seen.size).toBe(500);
    for (const id of seen) expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});

describe('AwsObjectStore', () => {
  // The mock replaces `send` on the client class, so any S3Client instance works.
  const client = () => new S3Client({ region: 'us-west-2' });

  it('puts with If-None-Match: * and the correlation-id metadata; 412 means "already there"', async () => {
    const s3 = mockClient(S3Client);
    const store = new AwsObjectStore({ client: client(), bucket: 'b', clock: new TestClock() });
    s3.on(PutObjectCommand).resolves({});
    expect(
      await store.putIfAbsent('k', new Uint8Array([1]), 'application/json', {
        'correlation-id': 'c',
      }),
    ).toBe(true);
    expect(s3.commandCalls(PutObjectCommand)[0]?.args[0].input).toMatchObject({
      Bucket: 'b',
      Key: 'k',
      IfNoneMatch: '*',
      ContentType: 'application/json',
      Metadata: { 'correlation-id': 'c' },
    });
    s3.on(PutObjectCommand).rejects(
      Object.assign(new Error('x'), {
        name: 'PreconditionFailed',
        $metadata: { httpStatusCode: 412 },
      }),
    );
    expect(await store.putIfAbsent('k', new Uint8Array([1]), 'application/json')).toBe(false);
    s3.on(PutObjectCommand).rejects(new Error('boom'));
    await expect(store.putIfAbsent('k', new Uint8Array([1]), 'application/json')).rejects.toThrow(
      'boom',
    );
    s3.restore();
  });

  it('gets bytes, maps NoSuchKey to undefined, and deletes', async () => {
    const s3 = mockClient(S3Client);
    const store = new AwsObjectStore({ client: client(), bucket: 'b', clock: new TestClock() });
    s3.on(GetObjectCommand).resolves({
      Body: { transformToByteArray: () => Promise.resolve(new TextEncoder().encode('hi')) },
    } as never);
    expect(new TextDecoder().decode(await store.get('k'))).toBe('hi');
    s3.on(GetObjectCommand).rejects(Object.assign(new Error('x'), { name: 'NoSuchKey' }));
    expect(await store.get('k')).toBeUndefined();
    s3.on(DeleteObjectCommand).resolves({});
    await store.delete('k');
    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(1);
    s3.restore();
  });

  it('presigns a GET whose URL carries the requested expiry', async () => {
    const store = new AwsObjectStore({
      client: new S3Client({
        region: 'us-west-2',
        credentials: { accessKeyId: 'a', secretAccessKey: 's' },
      }),
      bucket: 'b',
      clock: new TestClock(),
    });
    const out = await store.presignGet('projects/p/k.json', 900);
    expect(out.url).toContain('X-Amz-Expires=900');
    expect(out.url).toContain('projects/p/k.json');
    expect(out.expiresAt).toBe('2026-01-01T00:15:00.000Z');
  });
});

describe('AwsSfn', () => {
  it('starts with the run ID as the name and treats ExecutionAlreadyExists as success', async () => {
    const m = mockClient(SFNClient);
    const sfn = new AwsSfn({ client: new SFNClient({ region: 'us-west-2' }), stateMachineArn: SM });
    m.on(StartExecutionCommand).resolves({ executionArn: 'arn:exec' });
    expect(await sfn.startExecution({ name: 'run-1', input: '{}' })).toEqual({
      executionArn: 'arn:exec',
    });
    expect(m.commandCalls(StartExecutionCommand)[0]?.args[0].input).toEqual({
      stateMachineArn: SM,
      name: 'run-1',
      input: '{}',
    });
    m.on(StartExecutionCommand).rejects(
      Object.assign(new Error('x'), { name: 'ExecutionAlreadyExists' }),
    );
    expect(await sfn.startExecution({ name: 'run-1', input: '{}' })).toEqual({
      executionArn: executionArnOf(SM, 'run-1'),
    });
    expect(executionArnOf(SM, 'run-1')).toBe(
      'arn:aws:states:us-west-2:000000000000:execution:run:run-1',
    );
    m.on(StartExecutionCommand).rejects(new Error('throttled'));
    await expect(sfn.startExecution({ name: 'run-2', input: '{}' })).rejects.toThrow('throttled');
    m.on(StopExecutionCommand).resolves({});
    await sfn.stopExecution({ executionArn: 'arn:exec', cause: 'simtj:cancel' });
    expect(m.commandCalls(StopExecutionCommand)).toHaveLength(1);
    m.restore();
  });
});

describe('AwsEcs and AwsSsm', () => {
  it('stops a task on the cluster with a reason', async () => {
    const m = mockClient(ECSClient);
    m.on(StopTaskCommand).resolves({});
    await new AwsEcs({ client: new ECSClient({ region: 'us-west-2' }), cluster: 'c' }).stopTask({
      taskArn: 'arn:task',
      reason: 'simtj:cancel',
    });
    expect(m.commandCalls(StopTaskCommand)[0]?.args[0].input).toEqual({
      cluster: 'c',
      task: 'arn:task',
      reason: 'simtj:cancel',
    });
    m.restore();
  });

  it('reads a parameter; a missing one is undefined; other errors propagate', async () => {
    const m = mockClient(SSMClient);
    const ssm = new AwsSsm(new SSMClient({ region: 'us-west-2' }));
    m.on(GetParameterCommand).resolves({ Parameter: { Value: '5' } });
    expect(await ssm.getParameter('/p')).toBe('5');
    m.on(GetParameterCommand).rejects(Object.assign(new Error('x'), { name: 'ParameterNotFound' }));
    expect(await ssm.getParameter('/p')).toBeUndefined();
    m.on(GetParameterCommand).rejects(new Error('throttled'));
    await expect(ssm.getParameter('/p')).rejects.toThrow('throttled');
    m.restore();
  });
});

describe('EmfMetrics', () => {
  it('writes one EMF line per call with the dimensions given and nothing else', () => {
    const lines: string[] = [];
    const metrics = new EmfMetrics(
      (l) => lines.push(l),
      () => 1000,
    );
    metrics.count('RunsCreated', 1, { environment: 'dev' });
    metrics.duration('Admission', 12.5);
    const first = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(first).toMatchObject({ environment: 'dev', RunsCreated: 1 });
    expect(
      (first['_aws'] as { CloudWatchMetrics: { Dimensions: string[][] }[] }).CloudWatchMetrics[0]
        ?.Dimensions,
    ).toEqual([['environment']]);
    expect(JSON.parse(lines[1] as string)).toMatchObject({ Admission: 12.5 });
  });
});
