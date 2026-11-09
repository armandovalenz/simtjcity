import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { ConditionFailed, TransactionCanceled } from '../../ports/db.js';
import type { Condition } from '../../ports/types.js';
import { TestClock } from '../memory/clock.js';
import { MemoryDb, evaluateCondition } from '../memory/db.js';
import { AwsDb } from './db.js';
import { ExpressionBuilder, compileCondition, compileConditionWithTtl } from './expression.js';

// Every test here runs against aws-sdk-client-mock. Nothing reaches AWS and no
// credentials are used.
const ddb = mockClient(DynamoDBDocumentClient);
const clock = new TestClock();
const nowS = clock.now().getTime() / 1000;

function makeDb(): AwsDb {
  return new AwsDb({
    client: DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-west-2' })),
    projectsTable: 'Projects-T',
    simulationsTable: 'Simulations-T',
    projectItemsIndexName: 'ProjectItemsIndex-T',
    clock,
  });
}

function expectNames(
  input: { ExpressionAttributeNames?: Record<string, string> | undefined },
  expected: string[],
) {
  expect(Object.values(input.ExpressionAttributeNames ?? {}).sort()).toEqual([...expected].sort());
}

beforeEach(() => {
  ddb.reset();
});

describe('condition translation', () => {
  const translate = (cond: Condition) => {
    const b = new ExpressionBuilder();
    const expression = compileCondition(cond, b);
    return { expression, ...b.attributes() };
  };

  it('translates every kind', () => {
    expect(translate({ kind: 'attributeNotExists', attribute: 'PK' })).toEqual({
      expression: 'attribute_not_exists(#n0)',
      ExpressionAttributeNames: { '#n0': 'PK' },
    });
    expect(translate({ kind: 'attributeExists', attribute: 'PK' }).expression).toBe(
      'attribute_exists(#n0)',
    );
    expect(translate({ kind: 'equals', attribute: 'state', value: 'X' })).toEqual({
      expression: '#n0 = :v0',
      ExpressionAttributeNames: { '#n0': 'state' },
      ExpressionAttributeValues: { ':v0': 'X' },
    });
    expect(translate({ kind: 'in', attribute: 'status', values: ['A', 'B'] })).toEqual({
      expression: '#n0 IN (:v0, :v1)',
      ExpressionAttributeNames: { '#n0': 'status' },
      ExpressionAttributeValues: { ':v0': 'A', ':v1': 'B' },
    });
  });

  it('translates lessThan to `attr < :v`', () => {
    expect(translate({ kind: 'lessThan', attribute: 'expiresAt', value: 1700 })).toEqual({
      expression: '#n0 < :v0',
      ExpressionAttributeNames: { '#n0': 'expiresAt' },
      ExpressionAttributeValues: { ':v0': 1700 },
    });
  });

  it('translates or to `(c1) OR (c2)` and and to `(c1) AND (c2)`', () => {
    const or = translate({
      kind: 'or',
      conditions: [
        { kind: 'attributeNotExists', attribute: 'PK' },
        { kind: 'lessThan', attribute: 'expiresAt', value: 5 },
      ],
    });
    expect(or.expression).toBe('(attribute_not_exists(#n0)) OR (#n1 < :v0)');
    expect(or.ExpressionAttributeNames).toEqual({ '#n0': 'PK', '#n1': 'expiresAt' });
    expect(or.ExpressionAttributeValues).toEqual({ ':v0': 5 });
    const and = translate({
      kind: 'and',
      conditions: [
        { kind: 'attributeExists', attribute: 'PK' },
        { kind: 'equals', attribute: 'a', value: 1 },
      ],
    });
    expect(and.expression).toBe('(attribute_exists(#n0)) AND (#n1 = :v0)');
  });

  it('nests and/or with parentheses', () => {
    const { expression } = translate({
      kind: 'and',
      conditions: [
        { kind: 'equals', attribute: 'a', value: 1 },
        {
          kind: 'or',
          conditions: [
            { kind: 'attributeNotExists', attribute: 'b' },
            { kind: 'lessThan', attribute: 'c', value: 2 },
          ],
        },
      ],
    });
    expect(expression).toBe('(#n0 = :v0) AND ((attribute_not_exists(#n1)) OR (#n2 < :v1))');
  });

  it('sends a map for equality on `reserved` (document equality)', () => {
    const reserved = { projectId: 'prj-1', versionId: 'v000002' };
    const { expression, ExpressionAttributeValues } = translate({
      kind: 'equals',
      attribute: 'reserved',
      value: reserved,
    });
    expect(expression).toBe('#n0 = :v0');
    expect(ExpressionAttributeValues).toEqual({ ':v0': reserved });
  });

  it('gives empty and/or/in a constant truth value, never an invalid expression', () => {
    expect(translate({ kind: 'or', conditions: [] }).expression).toContain('AND');
    expect(translate({ kind: 'in', attribute: 'x', values: [] }).expression).toContain(
      'attribute_exists(#n0) AND attribute_not_exists(#n0)',
    );
    expect(translate({ kind: 'and', conditions: [] }).expression).toContain('OR');
  });

  it('rejects an undefined value', () => {
    expect(() => translate({ kind: 'equals', attribute: 'a', value: undefined })).toThrow(
      TypeError,
    );
  });
});

describe('TTL-as-absent condition wrapper', () => {
  const wrapped = (cond: Condition) => {
    const b = new ExpressionBuilder();
    const expression = compileConditionWithTtl(cond, b, nowS);
    return { expression, ...b.attributes() };
  };

  it('adds the expired branch when the condition holds on an absent item', () => {
    const w = wrapped({ kind: 'attributeNotExists', attribute: 'PK' });
    expect(w.expression).toBe('(NOT (#n0 < :v0) AND (attribute_not_exists(#n1))) OR (#n0 < :v0)');
    expect(w.ExpressionAttributeValues).toEqual({ ':v0': nowS });
    expect(w.ExpressionAttributeNames).toEqual({ '#n0': 'expiresAt', '#n1': 'PK' });
  });

  it('does not let an expired item satisfy a condition that fails on an absent item', () => {
    const w = wrapped({ kind: 'attributeExists', attribute: 'PK' });
    expect(w.expression).toBe('(NOT (#n0 < :v0) AND (attribute_exists(#n1)))');
  });

  it('keeps the explicit idempotency condition intact inside the wrapper', () => {
    const w = wrapped({
      kind: 'or',
      conditions: [
        { kind: 'attributeNotExists', attribute: 'PK' },
        { kind: 'lessThan', attribute: 'expiresAt', value: 99 },
      ],
    });
    expect(w.expression).toContain('(attribute_not_exists(#n1)) OR (#n0 < :v1)');
    expect(w.ExpressionAttributeValues).toMatchObject({ ':v0': nowS, ':v1': 99 });
  });

  it('agrees with the memory evaluator on whether an absent item passes', () => {
    const conds: Condition[] = [
      { kind: 'attributeNotExists', attribute: 'PK' },
      { kind: 'attributeExists', attribute: 'PK' },
      { kind: 'equals', attribute: 'a', value: 1 },
      { kind: 'in', attribute: 'a', values: [1] },
      { kind: 'lessThan', attribute: 'a', value: 1 },
      { kind: 'and', conditions: [] },
      { kind: 'or', conditions: [] },
      {
        kind: 'or',
        conditions: [
          { kind: 'attributeNotExists', attribute: 'PK' },
          { kind: 'equals', attribute: 'a', value: 1 },
        ],
      },
    ];
    for (const cond of conds) {
      const hasExpiredBranch = wrapped(cond).expression.endsWith('OR (#n0 < :v0)');
      expect(hasExpiredBranch, JSON.stringify(cond)).toBe(evaluateCondition(cond, undefined));
    }
  });
});

describe('AwsDb reads', () => {
  it('get is a GetItem on the projects table with ConsistentRead when asked', async () => {
    ddb.on(GetCommand).resolves({ Item: { PK: 'a', SK: 'b', n: 1 } });
    const item = await makeDb().get({ PK: 'a', SK: 'b' }, { consistent: true });
    expect(item).toEqual({ PK: 'a', SK: 'b', n: 1 });
    expect(ddb.commandCalls(GetCommand)[0]?.args[0].input).toEqual({
      TableName: 'Projects-T',
      Key: { PK: 'a', SK: 'b' },
      ConsistentRead: true,
    });
  });

  it('get is eventually consistent unless asked, and reads the simulations table by option', async () => {
    ddb.on(GetCommand).resolves({});
    expect(await makeDb().get({ PK: 'a', SK: 'b' }, { table: 'simulations' })).toBeNull();
    expect(ddb.commandCalls(GetCommand)[0]?.args[0].input).toMatchObject({
      TableName: 'Simulations-T',
      ConsistentRead: false,
    });
  });

  it('treats an item past its TTL as absent, and keeps one that has not expired', async () => {
    ddb
      .on(GetCommand)
      .resolvesOnce({ Item: { PK: 'a', SK: 'b', expiresAt: nowS - 1 } })
      .resolvesOnce({ Item: { PK: 'a', SK: 'b', expiresAt: nowS + 1 } });
    expect(await makeDb().get({ PK: 'a', SK: 'b' })).toBeNull();
    expect(await makeDb().get({ PK: 'a', SK: 'b' })).not.toBeNull();
  });

  it('batchGet is consistent, keeps key order, nulls absent and expired, and retries unprocessed keys', async () => {
    ddb
      .on(BatchGetCommand)
      .resolvesOnce({
        Responses: { 'Projects-T': [{ PK: 'p2', SK: 'META' }] },
        UnprocessedKeys: { 'Projects-T': { Keys: [{ PK: 'p1', SK: 'META' }] } },
      })
      .resolvesOnce({
        Responses: {
          'Projects-T': [
            { PK: 'p1', SK: 'META' },
            { PK: 'p3', SK: 'META', expiresAt: 1 },
          ],
        },
      });
    const out = await makeDb().batchGet([
      { PK: 'p1', SK: 'META' },
      { PK: 'p2', SK: 'META' },
      { PK: 'p3', SK: 'META' },
      { PK: 'p4', SK: 'META' },
    ]);
    expect(out).toEqual([{ PK: 'p1', SK: 'META' }, { PK: 'p2', SK: 'META' }, null, null]);
    const calls = ddb.commandCalls(BatchGetCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args[0].input.RequestItems?.['Projects-T']?.ConsistentRead).toBe(true);
  });

  it('batchGet fails rather than loop forever on persistent unprocessed keys', async () => {
    ddb.on(BatchGetCommand).resolves({
      UnprocessedKeys: { 'Projects-T': { Keys: [{ PK: 'p1', SK: 'META' }] } },
    });
    await expect(makeDb().batchGet([{ PK: 'p1', SK: 'META' }])).rejects.toThrow(/unprocessed/);
  });

  it('rejects an empty or oversized batchGet', async () => {
    await expect(makeDb().batchGet([])).rejects.toThrow(RangeError);
    const many = Array.from({ length: 101 }, (_, i) => ({ PK: `p${String(i)}`, SK: 'META' }));
    await expect(makeDb().batchGet(many)).rejects.toThrow(RangeError);
  });
});

describe('AwsDb query', () => {
  it('base-table list: KeyConditionExpression on PK with begins_with on SK', async () => {
    ddb.on(QueryCommand).resolves({ Items: [] });
    await makeDb().query({
      pk: 'PROJECT#prj-1',
      skBeginsWith: 'SCENARIO#',
      forward: false,
      limit: 25,
      consistent: true,
    });
    const input = ddb.commandCalls(QueryCommand)[0]?.args[0].input;
    expect(input).toMatchObject({
      TableName: 'Projects-T',
      KeyConditionExpression: '#n0 = :v0 AND begins_with(#n1, :v1)',
      ExpressionAttributeValues: { ':v0': 'PROJECT#prj-1', ':v1': 'SCENARIO#' },
      ScanIndexForward: false,
      Limit: 25,
      ConsistentRead: true,
    });
    expect(input?.IndexName).toBeUndefined();
    expectNames(input ?? {}, ['PK', 'SK']);
  });

  it('GSI1 list uses GSI1PK and GSI1SK and no ConsistentRead', async () => {
    ddb.on(QueryCommand).resolves({ Items: [] });
    await makeDb().query({ index: 'GSI1', pk: 'PROJECTS', forward: true, limit: 50 });
    const input = ddb.commandCalls(QueryCommand)[0]?.args[0].input;
    expect(input?.IndexName).toBe('GSI1');
    expect(input?.KeyConditionExpression).toBe('#n0 = :v0');
    expectNames(input ?? {}, ['GSI1PK']);
    expect(input?.ConsistentRead).toBeUndefined();
    expect(input?.ScanIndexForward).toBe(true);
  });

  it('MemberIndex list uses MemberPK / MemberSK', async () => {
    ddb.on(QueryCommand).resolves({ Items: [] });
    await makeDb().query({
      index: 'MemberIndex',
      pk: 'USER#sub-1',
      skBeginsWith: 'PROJECT#',
      forward: true,
      limit: 10,
    });
    const input = ddb.commandCalls(QueryCommand)[0]?.args[0].input;
    expect(input?.IndexName).toBe('MemberIndex');
    expectNames(input ?? {}, ['MemberPK', 'MemberSK']);
  });

  it('ProjectItemsIndex query takes the index name from PROJECT_ITEMS_INDEX_NAME, on either table (29.14)', async () => {
    ddb.on(QueryCommand).resolves({ Items: [] });
    await makeDb().query({
      index: 'ProjectItemsIndex',
      pk: 'PROJECTITEMS#prj-1',
      forward: true,
      limit: 100,
    });
    await makeDb().query({
      table: 'simulations',
      index: 'ProjectItemsIndex',
      pk: 'PROJECTITEMS#prj-1',
      forward: true,
      limit: 100,
    });
    const calls = ddb.commandCalls(QueryCommand).map((c) => c.args[0].input);
    expect(calls.map((c) => c.IndexName)).toEqual(['ProjectItemsIndex-T', 'ProjectItemsIndex-T']);
    expect(calls.map((c) => c.TableName)).toEqual(['Projects-T', 'Simulations-T']);
    expectNames(calls[0] ?? {}, ['ProjectItemsPK']);
  });

  it('returns lastKey when DynamoDB paginates, passes startKey through, and drops expired items', async () => {
    ddb.on(QueryCommand).resolves({
      Items: [
        { PK: 'a', SK: '1' },
        { PK: 'a', SK: '2', expiresAt: nowS - 10 },
      ],
      LastEvaluatedKey: { PK: 'a', SK: '2' },
    });
    const page = await makeDb().query({
      pk: 'a',
      forward: true,
      limit: 2,
      startKey: { PK: 'a', SK: '0' },
    });
    expect(page.items).toEqual([{ PK: 'a', SK: '1' }]);
    expect(page.lastKey).toEqual({ PK: 'a', SK: '2' });
    expect(ddb.commandCalls(QueryCommand)[0]?.args[0].input.ExclusiveStartKey).toEqual({
      PK: 'a',
      SK: '0',
    });
  });

  it('omits lastKey on the last page', async () => {
    ddb.on(QueryCommand).resolves({ Items: [] });
    expect(await makeDb().query({ pk: 'a', forward: true, limit: 1 })).toEqual({ items: [] });
  });

  it('rejects a bad limit, an empty pk, and skBeginsWith on a keyless-sort index', async () => {
    const db = makeDb();
    await expect(db.query({ pk: 'a', forward: true, limit: 0 })).rejects.toThrow(RangeError);
    await expect(db.query({ pk: 'a', forward: true, limit: 1001 })).rejects.toThrow(RangeError);
    await expect(db.query({ pk: '', forward: true, limit: 1 })).rejects.toThrow(TypeError);
    await expect(
      db.query({ index: 'ProjectItemsIndex', pk: 'x', skBeginsWith: 'y', forward: true, limit: 1 }),
    ).rejects.toThrow(TypeError);
    expect(ddb.commandCalls(QueryCommand)).toHaveLength(0);
  });
});

describe('AwsDb writes', () => {
  it('put sends the item with the TTL-wrapped condition and maps a failed condition to ConditionFailed', async () => {
    ddb.on(PutCommand).resolves({});
    await makeDb().put({ PK: 'a', SK: 'b' }, { kind: 'attributeNotExists', attribute: 'PK' });
    const input = ddb.commandCalls(PutCommand)[0]?.args[0].input;
    expect(input?.TableName).toBe('Projects-T');
    expect(input?.Item).toEqual({ PK: 'a', SK: 'b' });
    expect(input?.ConditionExpression).toContain('attribute_not_exists(#n1)');
    expect(input?.ExpressionAttributeValues).toEqual({ ':v0': nowS });

    const failure = Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
    ddb.on(PutCommand).rejects(failure);
    await expect(
      makeDb().put({ PK: 'a', SK: 'b' }, { kind: 'attributeNotExists', attribute: 'PK' }),
    ).rejects.toBeInstanceOf(ConditionFailed);
  });

  it('put without a condition has no ConditionExpression; other errors pass through', async () => {
    ddb.on(PutCommand).resolves({});
    await makeDb().put({ PK: 'a', SK: 'b' });
    const input = ddb.commandCalls(PutCommand)[0]?.args[0].input;
    expect(input?.ConditionExpression).toBeUndefined();
    expect(input?.ExpressionAttributeNames).toBeUndefined();
    ddb.on(PutCommand).rejects(new Error('ProvisionedThroughputExceededException'));
    await expect(makeDb().put({ PK: 'a', SK: 'b' })).rejects.not.toBeInstanceOf(ConditionFailed);
  });

  it('the idempotency put carries the explicit `attribute_not_exists(PK) OR expiresAt < :now` condition', async () => {
    ddb.on(PutCommand).resolves({});
    await makeDb().put(
      { PK: 'IDEM#s', SK: 'k' },
      {
        kind: 'or',
        conditions: [
          { kind: 'attributeNotExists', attribute: 'PK' },
          { kind: 'lessThan', attribute: 'expiresAt', value: 1234 },
        ],
      },
    );
    const input = ddb.commandCalls(PutCommand)[0]?.args[0].input;
    expect(input?.ConditionExpression).toContain('(attribute_not_exists(#n1)) OR (#n0 < :v1)');
    expect(input?.ExpressionAttributeValues).toEqual({ ':v0': nowS, ':v1': 1234 });
  });

  it('update builds SET and REMOVE, returns ALL_NEW, and maps a failed condition', async () => {
    ddb.on(UpdateCommand).resolves({ Attributes: { PK: 'a', SK: 'b', state: 'DONE' } });
    const out = await makeDb().update(
      { PK: 'a', SK: 'b' },
      { set: { state: 'DONE' }, remove: ['lockExpiresAt', 'reserved'] },
      { kind: 'equals', attribute: 'lockExpiresAt', value: 77 },
    );
    expect(out).toEqual({ PK: 'a', SK: 'b', state: 'DONE' });
    const input = ddb.commandCalls(UpdateCommand)[0]?.args[0].input;
    expect(input?.UpdateExpression).toBe('SET #n0 = :v0 REMOVE #n1, #n2');
    expect(input?.ReturnValues).toBe('ALL_NEW');
    expect(input?.Key).toEqual({ PK: 'a', SK: 'b' });
    expect(input?.ConditionExpression).toContain('#n1 = :v2');
    expect(input?.ExpressionAttributeValues).toMatchObject({ ':v0': 'DONE', ':v2': 77 });

    ddb
      .on(UpdateCommand)
      .rejects(Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' }));
    await expect(
      makeDb().update(
        { PK: 'a', SK: 'b' },
        { set: { a: 1 } },
        { kind: 'attributeExists', attribute: 'PK' },
      ),
    ).rejects.toBeInstanceOf(ConditionFailed);
  });

  it('update on the simulations table, and an empty update stays a valid no-op expression', async () => {
    ddb.on(UpdateCommand).resolves({ Attributes: { PK: 'a', SK: 'b' } });
    await makeDb().update({ PK: 'a', SK: 'b' }, { table: 'simulations' });
    const input = ddb.commandCalls(UpdateCommand)[0]?.args[0].input;
    expect(input?.TableName).toBe('Simulations-T');
    expect(input?.UpdateExpression).toMatch(/^REMOVE #n\d$/);
  });

  it('update rejects an undefined value', async () => {
    await expect(makeDb().update({ PK: 'a', SK: 'b' }, { set: { a: undefined } })).rejects.toThrow(
      TypeError,
    );
  });

  it('delete and batchDelete target the right table; batchDelete reports unprocessed keys', async () => {
    ddb.on(DeleteCommand).resolves({});
    await makeDb().delete({ PK: 'a', SK: 'b' }, { table: 'simulations' });
    expect(ddb.commandCalls(DeleteCommand)[0]?.args[0].input).toEqual({
      TableName: 'Simulations-T',
      Key: { PK: 'a', SK: 'b' },
    });
    ddb.on(BatchWriteCommand).resolves({
      UnprocessedItems: { 'Projects-T': [{ DeleteRequest: { Key: { PK: 'b', SK: 'y' } } }] },
    });
    const out = await makeDb().batchDelete('projects', [
      { PK: 'a', SK: 'x' },
      { PK: 'b', SK: 'y' },
    ]);
    expect(out).toEqual({ unprocessed: [{ PK: 'b', SK: 'y' }] });
    expect(ddb.commandCalls(BatchWriteCommand)[0]?.args[0].input.RequestItems).toEqual({
      'Projects-T': [
        { DeleteRequest: { Key: { PK: 'a', SK: 'x' } } },
        { DeleteRequest: { Key: { PK: 'b', SK: 'y' } } },
      ],
    });
  });

  it('batchDelete rejects 0 or more than 25 keys', async () => {
    await expect(makeDb().batchDelete('projects', [])).rejects.toThrow(RangeError);
    const many = Array.from({ length: 26 }, (_, i) => ({ PK: `p${String(i)}`, SK: 's' }));
    await expect(makeDb().batchDelete('projects', many)).rejects.toThrow(RangeError);
  });
});

describe('AwsDb transact', () => {
  it('version write (5.1): Put attribute_not_exists on the new version and an equals head condition on the scenario', async () => {
    ddb.on(TransactWriteCommand).resolves({});
    await makeDb().transact([
      {
        kind: 'put',
        item: { PK: 'SCENARIO#scn-1', SK: 'VERSION#v000002' },
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
      {
        kind: 'update',
        key: { PK: 'PROJECT#prj-1', SK: 'SCENARIO#scn-1' },
        update: { set: { headVersionId: 'v000002' } },
        cond: { kind: 'equals', attribute: 'headVersionId', value: 'v000001' },
      },
    ]);
    const items = ddb.commandCalls(TransactWriteCommand)[0]?.args[0].input.TransactItems ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.Put?.ConditionExpression).toContain('attribute_not_exists');
    expect(items[0]?.Put?.TableName).toBe('Projects-T');
    expect(items[1]?.Update?.ConditionExpression).toContain('= :v');
    expect(Object.values(items[1]?.Update?.ExpressionAttributeValues ?? {})).toContain('v000001');
    expect(items[1]?.Update?.UpdateExpression).toBe('SET #n0 = :v0');
  });

  it('deletion start (29.1): attribute_not_exists on the record and attribute_exists on the Project item', async () => {
    ddb.on(TransactWriteCommand).resolves({});
    await makeDb().transact([
      {
        kind: 'put',
        item: { PK: 'PROJECTDELETION#prj-1', SK: 'META' },
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
      {
        kind: 'update',
        key: { PK: 'PROJECT#prj-1', SK: 'META' },
        update: { set: { deleting: true } },
        cond: { kind: 'attributeExists', attribute: 'PK' },
      },
    ]);
    const items = ddb.commandCalls(TransactWriteCommand)[0]?.args[0].input.TransactItems ?? [];
    expect(items[0]?.Put?.ConditionExpression).toContain('attribute_not_exists');
    expect(items[1]?.Update?.ConditionExpression).toContain('attribute_exists');
    expect(items[1]?.Update?.ConditionExpression).not.toContain('attribute_not_exists');
  });

  it('maps delete and check to Delete and ConditionCheck on the named table', async () => {
    ddb.on(TransactWriteCommand).resolves({});
    await makeDb().transact([
      { kind: 'delete', key: { PK: 'a', SK: 'b' }, table: 'simulations' },
      {
        kind: 'check',
        key: { PK: 'c', SK: 'd' },
        cond: { kind: 'equals', attribute: 'status', value: 'READY' },
      },
    ]);
    const items = ddb.commandCalls(TransactWriteCommand)[0]?.args[0].input.TransactItems ?? [];
    expect(items[0]?.Delete).toEqual({ TableName: 'Simulations-T', Key: { PK: 'a', SK: 'b' } });
    expect(items[1]?.ConditionCheck?.TableName).toBe('Projects-T');
    expect(items[1]?.ConditionCheck?.Key).toEqual({ PK: 'c', SK: 'd' });
  });

  it('maps TransactionCanceledException to TransactionCanceled with per-item reasons', async () => {
    ddb.on(TransactWriteCommand).rejects(
      Object.assign(new Error('canceled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
      }),
    );
    const error = await makeDb()
      .transact([
        { kind: 'delete', key: { PK: 'a', SK: 'b' } },
        { kind: 'delete', key: { PK: 'c', SK: 'd' } },
      ])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransactionCanceled);
    expect((error as TransactionCanceled).reasons).toEqual(['None', 'ConditionalCheckFailed']);
  });

  it('passes other errors through and rejects 0 or more than 100 operations', async () => {
    ddb.on(TransactWriteCommand).rejects(new Error('boom'));
    await expect(
      makeDb().transact([{ kind: 'delete', key: { PK: 'a', SK: 'b' } }]),
    ).rejects.toThrow('boom');
    await expect(makeDb().transact([])).rejects.toThrow(RangeError);
    const many = Array.from({ length: 101 }, (_, i) => ({
      kind: 'delete' as const,
      key: { PK: `p${String(i)}`, SK: 's' },
    }));
    await expect(makeDb().transact(many)).rejects.toThrow(RangeError);
  });
});

describe('AwsDb never scans (17.2, 29.14)', () => {
  it('sends no ScanCommand from any method', async () => {
    ddb.onAnyCommand().resolves({ Items: [], Responses: {}, Attributes: {} });
    const db = makeDb();
    await db.get({ PK: 'a', SK: 'b' });
    await db.batchGet([{ PK: 'a', SK: 'b' }]);
    await db.query({ pk: 'a', forward: true, limit: 1 });
    await db.put({ PK: 'a', SK: 'b' });
    await db.update({ PK: 'a', SK: 'b' }, { set: { a: 1 } });
    await db.delete({ PK: 'a', SK: 'b' });
    await db.batchDelete('projects', [{ PK: 'a', SK: 'b' }]);
    await db.transact([{ kind: 'delete', key: { PK: 'a', SK: 'b' } }]);
    expect(ddb.commandCalls(ScanCommand)).toHaveLength(0);
    expect(ddb.calls().length).toBeGreaterThan(0);
  });
});

describe('parity with the memory adapter', () => {
  it('both treat a condition-on-expired put the same way the wrapper encodes it', async () => {
    // Memory: an expired record is absent, so `attributeNotExists` passes.
    const memoryClock = new TestClock();
    const memory = new MemoryDb({ clock: memoryClock });
    const key = { PK: 'IDEM#s', SK: 'k' };
    await memory.put({ ...key, expiresAt: memoryClock.now().getTime() / 1000 + 10 });
    memoryClock.advanceSeconds(20);
    await expect(
      memory.put({ ...key, n: 2 }, { kind: 'attributeNotExists', attribute: 'PK' }),
    ).resolves.toBeUndefined();
    // AWS adapter: the same condition compiles with the expired branch.
    ddb.on(PutCommand).resolves({});
    await makeDb().put({ ...key, n: 2 }, { kind: 'attributeNotExists', attribute: 'PK' });
    expect(ddb.commandCalls(PutCommand)[0]?.args[0].input.ConditionExpression).toMatch(
      /OR \(#n0 < :v0\)$/,
    );
  });
});
