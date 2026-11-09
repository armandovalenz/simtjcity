// Task 25.1 self-test: the emulators behave as the adapters assume.
// Environment-dependent: DynamoDB Local + MinIO (see compose.yaml).
import { GetBucketVersioningCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStack, tableDefinitions, type LocalStack } from './tables.js';

let stack: LocalStack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(async () => {
  await stack.destroy();
});

describe('local emulator harness', () => {
  it('creates the buckets versioned', async () => {
    const out = await stack.raw.s3.send(
      new GetBucketVersioningCommand({ Bucket: stack.names.bucket }),
    );
    expect(out.Status).toBe('Enabled');
  });

  it('answers a second conditional PutObject with 412', async () => {
    const put = () =>
      stack.raw.s3.send(
        new PutObjectCommand({
          Bucket: stack.names.bucket,
          Key: 'selftest/object.json',
          Body: new Uint8Array([1]),
          IfNoneMatch: '*',
        }),
      );
    await put();
    await expect(put()).rejects.toMatchObject({ $metadata: { httpStatusCode: 412 } });
  });

  it('creates both tables with the design key schema and indexes', async () => {
    for (const definition of tableDefinitions(stack.names)) {
      const out = await stack.raw.ddb.send(
        new DescribeTableCommand({ TableName: definition.TableName }),
      );
      expect(out.Table?.KeySchema).toEqual(definition.KeySchema);
      const indexes = out.Table?.GlobalSecondaryIndexes ?? [];
      expect(indexes.map((g) => g.IndexName).sort()).toEqual(
        (definition.GlobalSecondaryIndexes ?? []).map((g) => g.IndexName).sort(),
      );
      const items = indexes.find((g) => g.IndexName === 'ProjectItemsIndex');
      expect(items?.KeySchema).toEqual([{ AttributeName: 'ProjectItemsPK', KeyType: 'HASH' }]);
      expect(items?.Projection?.ProjectionType).toBe(
        definition.TableName === stack.names.simulations ? 'INCLUDE' : 'KEYS_ONLY',
      );
    }
    const sim = await stack.raw.ddb.send(
      new DescribeTableCommand({ TableName: stack.names.simulations }),
    );
    const simItems = sim.Table?.GlobalSecondaryIndexes?.find(
      (g) => g.IndexName === 'ProjectItemsIndex',
    );
    expect(simItems?.Projection?.NonKeyAttributes).toEqual(['status']);
  });
});
