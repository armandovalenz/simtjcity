// Task 25.2: the AWS adapters against DynamoDB Local and MinIO.
// Environment-dependent: needs the emulators of compose.yaml; never skipped.
import { ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConditionFailed, TransactionCanceled } from '../../src/ports/db.js';
import { KeyExists } from '../../src/ports/blob.js';
import type { Item, Key } from '../../src/ports/types.js';
import { createStack, type LocalStack } from './tables.js';

let stack: LocalStack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(async () => {
  await stack.destroy();
});

const bytes = (n: number): Uint8Array => new Uint8Array([n]);

describe('AwsBlob on MinIO', () => {
  it('putImmutable twice gives KeyExists and keeps the first bytes', async () => {
    const key = 'projects/prj-a1/areas/area-1/revisions/net-1/boundary.geojson';
    await stack.blob.putImmutable(key, bytes(1), 'application/json');
    await expect(stack.blob.putImmutable(key, bytes(2), 'application/json')).rejects.toBeInstanceOf(
      KeyExists,
    );
    expect((await stack.blob.get(key))?.bytes).toEqual(bytes(1));
  });

  it('If-Match takes over with the current ETag and refuses a stale one', async () => {
    const key = 'projects/prj-a1/ai/req-1/result.json';
    const first = await stack.blob.putImmutable(key, bytes(1), 'application/json');
    const second = await stack.blob.putImmutable(key, bytes(2), 'application/json', {
      ifMatch: first.etag,
    });
    expect(second.etag).not.toBe(first.etag);
    await expect(
      stack.blob.putImmutable(key, bytes(3), 'application/json', { ifMatch: first.etag }),
    ).rejects.toBeInstanceOf(KeyExists);
    expect((await stack.blob.get(key))?.bytes).toEqual(bytes(2));
  });

  // Not tested here: If-Match on an absent key. Real S3 answers 404 (the adapter maps it to
  // KeyExists); this MinIO release (2025-04-22) creates the object instead, so the case cannot
  // be verified against the emulator. The adapter branch is covered by the unit test in
  // src/adapters/aws/blob.test.ts only.

  it('deleteCurrent adds delete markers and leaves noncurrent versions (29.13)', async () => {
    const keys = ['projects/prj-del/a.json', 'projects/prj-del/b.json'];
    for (const [i, key] of keys.entries()) {
      await stack.blob.putImmutable(key, bytes(i), 'application/json');
    }
    const result = await stack.blob.deleteCurrent(keys);
    expect(result).toEqual({ deleted: keys, failed: [] });
    for (const key of keys) expect(await stack.blob.get(key)).toBeNull();
    const versions = await stack.raw.s3.send(
      new ListObjectVersionsCommand({ Bucket: stack.names.bucket, Prefix: 'projects/prj-del/' }),
    );
    expect((versions.Versions ?? []).map((v) => v.Key).sort()).toEqual(keys);
    expect((versions.DeleteMarkers ?? []).map((v) => v.Key).sort()).toEqual(keys);
    // The listing of current objects is empty.
    expect((await stack.blob.list('projects/prj-del/')).objects).toEqual([]);
  });
});

describe('AwsDb on DynamoDB Local', () => {
  it('TransactWriteItems cancellation reasons for the head condition and attribute_not_exists', async () => {
    const head: Key = { PK: 'SCENARIO#scn-t1', SK: 'META' };
    await stack.db.put({ ...head, headVersionId: 'v000001' });
    const created = { PK: 'SCENARIO#scn-t1', SK: 'VERSION#v000002' };
    await stack.db.put(created);
    const ops = (expected: string) => [
      {
        kind: 'update' as const,
        key: head,
        update: { set: { headVersionId: 'v000002' } },
        cond: { kind: 'equals' as const, attribute: 'headVersionId', value: expected },
      },
      {
        kind: 'put' as const,
        item: created,
        cond: { kind: 'attributeNotExists' as const, attribute: 'PK' },
      },
    ];
    // Stale head only: reason 0 is the condition, reason 1 is None.
    const staleOnly = await stack.db
      .transact([
        ...ops('v000000').slice(0, 1),
        {
          kind: 'put',
          item: { PK: 'SCENARIO#scn-t1', SK: 'VERSION#v000003' },
          cond: { kind: 'attributeNotExists', attribute: 'PK' },
        },
      ])
      .catch((e: unknown) => e);
    expect(staleOnly).toBeInstanceOf(TransactionCanceled);
    expect((staleOnly as TransactionCanceled).reasons).toEqual(['ConditionalCheckFailed', 'None']);
    // Duplicate version only: head matches, the put's attribute_not_exists fails.
    const duplicate = await stack.db.transact(ops('v000001')).catch((e: unknown) => e);
    expect(duplicate).toBeInstanceOf(TransactionCanceled);
    expect((duplicate as TransactionCanceled).reasons).toEqual(['None', 'ConditionalCheckFailed']);
    // Nothing moved.
    expect((await stack.db.get(head, { consistent: true }))?.['headVersionId']).toBe('v000001');
    // The matching transaction commits both writes.
    const [headOp] = ops('v000001');
    if (headOp === undefined) throw new Error('unreachable');
    await stack.db.transact([
      headOp,
      {
        kind: 'put',
        item: { PK: 'SCENARIO#scn-t1', SK: 'VERSION#v000009' },
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
    ]);
    expect((await stack.db.get(head, { consistent: true }))?.['headVersionId']).toBe('v000002');
  });

  it('put with a failing condition throws ConditionFailed', async () => {
    const item = { PK: 'PROJECT#prj-c1', SK: 'META' };
    await stack.db.put(item, { kind: 'attributeNotExists', attribute: 'PK' });
    await expect(
      stack.db.put(item, { kind: 'attributeNotExists', attribute: 'PK' }),
    ).rejects.toBeInstanceOf(ConditionFailed);
  });

  it('batchGet reads consistently, keeps order and returns null for absent keys', async () => {
    await stack.db.put({ PK: 'PROJECT#prj-b1', SK: 'META', name: 'one' });
    await stack.db.put({ PK: 'PROJECT#prj-b2', SK: 'META', name: 'two' });
    const out = await stack.db.batchGet([
      { PK: 'PROJECT#prj-b2', SK: 'META' },
      { PK: 'PROJECT#prj-missing', SK: 'META' },
      { PK: 'PROJECT#prj-b1', SK: 'META' },
    ]);
    expect(out.map((i) => i?.['name'] ?? null)).toEqual(['two', null, 'one']);
  });

  async function pageAll(
    query: (startKey: Key | undefined) => Promise<{ items: Item[]; lastKey?: Key }>,
  ): Promise<{ keys: string[]; pages: number }> {
    const keys: string[] = [];
    let pages = 0;
    let startKey: Key | undefined;
    do {
      const page = await query(startKey);
      pages += 1;
      keys.push(...page.items.map((i) => `${String(i['PK'])}|${String(i['SK'])}`));
      startKey = page.lastKey;
    } while (startKey !== undefined);
    return { keys, pages };
  }

  it('MemberIndex pages through a user projects in project order', async () => {
    for (let i = 1; i <= 5; i += 1) {
      const id = `prj-m${String(i)}`;
      await stack.db.put({
        PK: `PROJECT#${id}`,
        SK: 'MEMBER#user-1',
        MemberPK: 'MEMBER#user-1',
        MemberSK: `PROJECT#${id}`,
        addedAt: '2026-01-01T00:00:00.000Z',
      });
    }
    await stack.db.put({
      PK: 'PROJECT#prj-mx',
      SK: 'MEMBER#user-2',
      MemberPK: 'MEMBER#user-2',
      MemberSK: 'PROJECT#prj-mx',
    });
    const { keys, pages } = await pageAll((startKey) =>
      stack.db.query({
        index: 'MemberIndex',
        pk: 'MEMBER#user-1',
        forward: true,
        limit: 2,
        ...(startKey === undefined ? {} : { startKey }),
      }),
    );
    expect(pages).toBe(3);
    expect(keys).toEqual([1, 2, 3, 4, 5].map((i) => `PROJECT#prj-m${String(i)}|MEMBER#user-1`));
    const projected = await stack.db.query({
      index: 'MemberIndex',
      pk: 'MEMBER#user-1',
      forward: false,
      limit: 1,
    });
    expect(projected.items[0]?.['addedAt']).toBe('2026-01-01T00:00:00.000Z');
    expect(projected.items[0]?.['MemberSK']).toBe('PROJECT#prj-m5');
  });

  it('GSI1 pages the admin project list newest first on both tables', async () => {
    for (let i = 1; i <= 5; i += 1) {
      await stack.db.put({
        PK: `PROJECT#prj-g${String(i)}`,
        SK: 'META',
        GSI1PK: 'PROJECTS',
        GSI1SK: `PROJECT#2026-01-0${String(i)}T00:00:00.000Z#prj-g${String(i)}`,
      });
      await stack.db.update(
        { PK: `RUN#run-g${String(i)}`, SK: 'META' },
        {
          table: 'simulations',
          set: {
            GSI1PK: 'SCENARIO#scn-g',
            GSI1SK: `STARTED#2026-01-0${String(i)}T00:00:00.000Z#run-g${String(i)}`,
          },
        },
      );
    }
    const projects = await pageAll((startKey) =>
      stack.db.query({
        index: 'GSI1',
        pk: 'PROJECTS',
        forward: false,
        limit: 2,
        ...(startKey === undefined ? {} : { startKey }),
      }),
    );
    expect(projects.pages).toBe(3);
    expect(projects.keys).toEqual([5, 4, 3, 2, 1].map((i) => `PROJECT#prj-g${String(i)}|META`));
    const runs = await pageAll((startKey) =>
      stack.db.query({
        table: 'simulations',
        index: 'GSI1',
        pk: 'SCENARIO#scn-g',
        skBeginsWith: 'STARTED#',
        forward: true,
        limit: 2,
        ...(startKey === undefined ? {} : { startKey }),
      }),
    );
    expect(runs.keys).toEqual([1, 2, 3, 4, 5].map((i) => `RUN#run-g${String(i)}|META`));
  });

  it('ProjectItemsIndex pages one project on both tables and projects status on runs', async () => {
    const own = 'PROJECTITEMS#prj-pi1';
    const other = 'PROJECTITEMS#prj-pi2';
    for (let i = 1; i <= 5; i += 1) {
      await stack.db.put({
        PK: `PROJECT#prj-pi1`,
        SK: `AREA#area-${String(i)}`,
        ProjectItemsPK: own,
      });
      await stack.db.update(
        { PK: `RUN#run-pi${String(i)}`, SK: 'META' },
        {
          table: 'simulations',
          set: { ProjectItemsPK: own, status: 'RUNNING', secret: 'not-projected' },
        },
      );
    }
    await stack.db.put({ PK: 'PROJECT#prj-pi2', SK: 'AREA#area-1', ProjectItemsPK: other });
    const projects = await pageAll((startKey) =>
      stack.db.query({
        index: 'ProjectItemsIndex',
        pk: own,
        forward: true,
        limit: 2,
        ...(startKey === undefined ? {} : { startKey }),
      }),
    );
    expect(projects.pages).toBe(3);
    expect(new Set(projects.keys).size).toBe(5);
    expect(projects.keys.every((k) => k.startsWith('PROJECT#prj-pi1|'))).toBe(true);
    const runs: Item[] = [];
    let startKey: Key | undefined;
    do {
      const page = await stack.db.query({
        table: 'simulations',
        index: 'ProjectItemsIndex',
        pk: own,
        forward: true,
        limit: 2,
        ...(startKey === undefined ? {} : { startKey }),
      });
      runs.push(...page.items);
      startKey = page.lastKey;
    } while (startKey !== undefined);
    expect(runs).toHaveLength(5);
    expect(runs.every((r) => r['status'] === 'RUNNING' && r['secret'] === undefined)).toBe(true);
  });
});
