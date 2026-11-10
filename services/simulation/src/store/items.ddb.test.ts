// Environment-dependent: runs against DynamoDB Local (`pnpm --filter @simtj/simulation test:ddb`).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createdRun } from '../../test/fakes.js';
import { createStack, type LocalStack } from '../../test/local/tables.js';
import { buildIdempotencyRecord, buildRunItem } from './items.js';

let stack: LocalStack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(async () => {
  await stack.destroy();
});

describe('ProjectItemsIndex (geo X-18)', () => {
  it('finds a Run item and an Idempotency_Record through the index, with status projected', async () => {
    const projectId = 'prj-index1';
    await stack.db.putItem(
      buildRunItem(createdRun('run-index1', { projectId, status: 'RUNNING' })),
    );
    await stack.db.putItem(
      buildIdempotencyRecord({
        sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        idempotencyKey: 'idem-0123456789abcdef',
        bodyHash: 'sha256:x',
        runId: 'run-index1',
        projectId,
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
    const out = await stack.db.query({
      index: 'ProjectItemsIndex',
      pk: `PROJECTITEMS#${projectId}`,
    });
    expect(out.items.map((i) => i['PK']).sort()).toEqual([
      'IDEMP#aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'RUN#run-index1',
    ]);
    const run = out.items.find((i) => i['PK'] === 'RUN#run-index1');
    expect(run?.['status']).toBe('RUNNING');
  });

  it('does not index the counters', async () => {
    await stack.db.updateItem({ key: { PK: 'LIMITS', SK: 'ACTIVE_RUNS' }, add: { activeRuns: 1 } });
    const out = await stack.db.query({ index: 'ProjectItemsIndex', pk: 'LIMITS' });
    expect(out.items).toEqual([]);
  });
});
