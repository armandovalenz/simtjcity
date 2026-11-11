import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { comparisonResultKey, runResultManifestKey } from '@simtj/contracts';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { StoreUnavailableError } from '../app/ports.js';
import { DynamoMetaStore, type DocSender } from './dynamodb.js';
import { S3BlobStore, type S3Sender } from './s3.js';
import { createRequestScope } from './scope.js';

// An injected SDK `send` stub; no AWS call is made.
function awsError(name: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(name), { name, ...extra });
}

function dynamo(send: DocSender['send']): {
  store: DynamoMetaStore;
  scope: ReturnType<typeof createRequestScope>;
} {
  const scope = createRequestScope();
  return {
    scope,
    store: new DynamoMetaStore({
      client: { send },
      projectsTable: 'projects-table',
      simulationsTable: 'simulations-table',
      scope,
    }),
  };
}
const PROJECT = 'prj-00000000000000000000000001';
const item = { PK: 'COMPARISON#cmp-x', SK: 'META' };

describe('Feature: scenario-comparison', () => {
  describe('DynamoMetaStore', () => {
    const reasons = (a: string, b: string): Error =>
      awsError('TransactionCanceledException', {
        CancellationReasons: [{ Code: a }, { Code: b }],
      });
    it.each([
      [['None', 'None'], 'written'],
      [['ConditionalCheckFailed', 'None'], 'exists'],
      [['None', 'ConditionalCheckFailed'], 'projectGone'],
      [['ConditionalCheckFailed', 'ConditionalCheckFailed'], 'existsAndProjectGone'],
    ] as const)('maps cancellation reasons %j to %s', async ([a, b], expected) => {
      const { store } = dynamo((command) => {
        expect(command).toBeInstanceOf(TransactWriteCommand);
        return expected === 'written' ? Promise.resolve({}) : Promise.reject(reasons(a, b));
      });
      expect(await store.putPointerIfProjectActive(item, PROJECT)).toBe(expected);
    });
    it('builds the Put with attribute_not_exists(PK) and the project ConditionCheck', async () => {
      let seen: TransactWriteCommand | undefined;
      const { store } = dynamo((command) => {
        seen = command as TransactWriteCommand;
        return Promise.resolve({});
      });
      await store.putPointerIfProjectActive(item, PROJECT);
      const items = seen?.input.TransactItems ?? [];
      expect(items).toHaveLength(2);
      expect(items[0]?.Put?.ConditionExpression).toBe('attribute_not_exists(PK)');
      expect(items[1]?.ConditionCheck?.Key).toEqual({ PK: `PROJECT#${PROJECT}`, SK: 'META' });
      expect(items[1]?.ConditionCheck?.ConditionExpression).toBe(
        'attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)',
      );
    });
    it.each(['ThrottlingException', 'InternalServerError', 'TransactionConflict'])(
      '%s throws StoreUnavailableError',
      async (name) => {
        const { store } = dynamo(() => Promise.reject(awsError(name)));
        await expect(store.putPointerIfProjectActive(item, PROJECT)).rejects.toBeInstanceOf(
          StoreUnavailableError,
        );
        await expect(store.get('projects', { PK: 'a', SK: 'b' })).rejects.toBeInstanceOf(
          StoreUnavailableError,
        );
      },
    );
    it('a cancellation with no ConditionalCheckFailed reason is unavailable, not "written"', async () => {
      const { store } = dynamo(() => Promise.reject(reasons('TransactionConflict', 'None')));
      await expect(store.putPointerIfProjectActive(item, PROJECT)).rejects.toBeInstanceOf(
        StoreUnavailableError,
      );
    });
    it('get uses the right table, a consistent read and the handler signal', async () => {
      const calls: { command: GetCommand; signal: AbortSignal | undefined }[] = [];
      const { store, scope } = dynamo((command, options) => {
        calls.push({ command: command as GetCommand, signal: options?.abortSignal });
        return Promise.resolve({ Item: { PK: 'a', SK: 'b' } });
      });
      const controller = new AbortController();
      scope.signal = controller.signal;
      expect(await store.get('simulations', { PK: 'a', SK: 'b' }, { consistent: true })).toEqual({
        PK: 'a',
        SK: 'b',
      });
      expect(calls[0]?.command.input.TableName).toBe('simulations-table');
      expect(calls[0]?.command.input.ConsistentRead).toBe(true);
      expect(calls[0]?.signal).toBe(controller.signal);
    });
    it('get returns null for a missing item', async () => {
      const { store } = dynamo(() => Promise.resolve({}));
      expect(await store.get('projects', { PK: 'a', SK: 'b' })).toBeNull();
    });
    it('queryGsi1 queries GSI1 descending with the limit and start key', async () => {
      let seen: QueryCommand | undefined;
      const { store } = dynamo((command) => {
        seen = command as QueryCommand;
        return Promise.resolve({
          Items: [item],
          LastEvaluatedKey: { PK: 'p', SK: 's', GSI1PK: 'g', GSI1SK: 'k' },
        });
      });
      const out = await store.queryGsi1('projects', {
        pk: 'PROJECT#x#COMPARISONS',
        forward: false,
        limit: 50,
        startKey: { PK: 'p0', SK: 's0' },
      });
      expect(seen?.input).toMatchObject({
        IndexName: 'GSI1',
        ScanIndexForward: false,
        Limit: 50,
        ExclusiveStartKey: { PK: 'p0', SK: 's0' },
      });
      expect(out.items).toEqual([item]);
      expect(out.lastKey?.GSI1SK).toBe('k');
    });
    it('the adapter source names no BatchGet, Update, Delete, Scan or plain Put command', async () => {
      const full = await readFile(new URL('./dynamodb.ts', import.meta.url), 'utf8');
      const source = full
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('//'))
        .join('\n');
      expect(source).not.toMatch(/BatchGet|UpdateCommand|DeleteCommand|ScanCommand|PutCommand/);
    });
  });

  describe('S3BlobStore', () => {
    function s3(send: S3Sender['send']): { store: S3BlobStore } {
      return {
        store: new S3BlobStore({ client: { send }, bucket: 'bucket', scope: createRequestScope() }),
      };
    }
    it.each([
      ['412', awsError('PreconditionFailed', { $metadata: { httpStatusCode: 412 } })],
      ['409', awsError('ConditionalRequestConflict', { $metadata: { httpStatusCode: 409 } })],
    ])('%s on putIfAbsent maps to exists', async (_n, error) => {
      const { store } = s3(() => Promise.reject(error));
      expect(await store.putIfAbsent('k', new Uint8Array([1]), { correlationId: 'c' })).toBe(
        'exists',
      );
    });
    it('putIfAbsent sends If-None-Match: * and reports written', async () => {
      let seen: PutObjectCommand | undefined;
      const { store } = s3((command) => {
        seen = command as PutObjectCommand;
        return Promise.resolve({});
      });
      expect(await store.putIfAbsent('k', new Uint8Array([1]), { correlationId: 'c' })).toBe(
        'written',
      );
      expect(seen?.input.IfNoneMatch).toBe('*');
      expect(seen?.input.Bucket).toBe('bucket');
    });
    it.each([
      ['ThrottlingException', 503],
      ['InternalError', 500],
    ])('%s throws StoreUnavailableError', async (name, httpStatusCode) => {
      const { store } = s3(() => Promise.reject(awsError(name, { $metadata: { httpStatusCode } })));
      await expect(
        store.putIfAbsent('k', new Uint8Array([1]), { correlationId: 'c' }),
      ).rejects.toBeInstanceOf(StoreUnavailableError);
      await expect(store.get('k')).rejects.toBeInstanceOf(StoreUnavailableError);
    });
    it('get maps NoSuchKey to null and returns bytes otherwise', async () => {
      const missing = s3(() =>
        Promise.reject(awsError('NoSuchKey', { $metadata: { httpStatusCode: 404 } })),
      );
      expect(await missing.store.get('k')).toBeNull();
      let seen: GetObjectCommand | undefined;
      const found = s3((command) => {
        seen = command as GetObjectCommand;
        return Promise.resolve({
          Body: { transformToByteArray: () => Promise.resolve(new Uint8Array([7])) },
        });
      });
      expect(await found.store.get('k')).toEqual(new Uint8Array([7]));
      expect(seen?.input.Key).toBe('k');
    });
    it('deleteWritten deletes a comparison result key and rejects a run output key', async () => {
      const sent: unknown[] = [];
      const { store } = s3((command) => {
        sent.push(command);
        return Promise.resolve({});
      });
      const ok = comparisonResultKey({
        projectId: PROJECT,
        comparisonId: 'cmp-0123456789abcdef0123456789',
      });
      await store.deleteWritten(ok);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toBeInstanceOf(DeleteObjectCommand);
      await expect(
        store.deleteWritten(
          runResultManifestKey({ projectId: PROJECT, runId: 'run-00000000000000000000000001' }),
        ),
      ).rejects.toBeInstanceOf(StoreUnavailableError);
      expect(sent).toHaveLength(1);
    });
  });
});
