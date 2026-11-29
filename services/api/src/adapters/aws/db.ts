import { tagAwsErrors } from '../../log/failure.js';
import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { ConditionFailed, TransactionCanceled, type Db } from '../../ports/db.js';
import type { Clock } from '../../ports/services.js';
import type { Condition, Item, Key, TableName, TransactOp, UpdateSpec } from '../../ports/types.js';
import {
  ExpressionBuilder,
  compileConditionWithTtl,
  compileUpdate,
  isExpired,
} from './expression.js';

const MAX_TRANSACT_ITEMS = 100;
const MAX_BATCH_GET_KEYS = 100;
const MAX_BATCH_DELETE_KEYS = 25;
const MAX_QUERY_LIMIT = 1000;
const MAX_BATCH_GET_ATTEMPTS = 4;

type IndexName = 'GSI1' | 'MemberIndex' | 'ProjectItemsIndex';

export interface AwsDbOptions {
  readonly client: DynamoDBDocumentClient;
  /** `PROJECTS_TABLE` */
  readonly projectsTable: string;
  /** `SIMULATIONS_TABLE` */
  readonly simulationsTable: string;
  /** `PROJECT_ITEMS_INDEX_NAME` */
  readonly projectItemsIndexName: string;
  /** Source of "now" for TTL-as-absent. */
  readonly clock: Clock;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : '';
}

/**
 * DynamoDB adapter over `lib-dynamodb`. There is no Scan: every read is a key
 * read or a Query. Items past their TTL are treated as absent, like the memory
 * adapter, because DynamoDB removes them lazily.
 *
 * Known difference: an `update` that upserts over an expired, not yet removed
 * item keeps that item's old attributes (the memory adapter starts from the key).
 */
export class AwsDb implements Db {
  private readonly client: DynamoDBDocumentClient;
  private readonly tableNames: Readonly<Record<TableName, string>>;
  private readonly indexNames: Readonly<Record<IndexName, string>>;
  private readonly clock: Clock;

  constructor(options: AwsDbOptions) {
    this.client = options.client;
    tagAwsErrors(options.client);
    this.clock = options.clock;
    this.tableNames = { projects: options.projectsTable, simulations: options.simulationsTable };
    this.indexNames = {
      GSI1: 'GSI1',
      MemberIndex: 'MemberIndex',
      ProjectItemsIndex: options.projectItemsIndexName,
    };
  }

  async get(key: Key, opts?: { consistent?: boolean; table?: TableName }): Promise<Item | null> {
    const out = await this.client.send(
      new GetCommand({
        TableName: this.table(opts?.table),
        Key: { PK: key.PK, SK: key.SK },
        ConsistentRead: opts?.consistent === true,
      }),
    );
    return this.live(out.Item);
  }

  async batchGet(keys: Key[]): Promise<(Item | null)[]> {
    if (keys.length === 0 || keys.length > MAX_BATCH_GET_KEYS) {
      throw new RangeError('ValidationException: BatchGetItem takes 1 to 100 keys');
    }
    const table = this.table('projects');
    const found = new Map<string, Item>();
    let pending: Record<string, unknown>[] = keys.map((k) => ({ PK: k.PK, SK: k.SK }));
    for (let attempt = 0; pending.length > 0; attempt += 1) {
      if (attempt >= MAX_BATCH_GET_ATTEMPTS) {
        throw new Error('BatchGetItem left unprocessed keys');
      }
      const out = await this.client.send(
        new BatchGetCommand({ RequestItems: { [table]: { Keys: pending, ConsistentRead: true } } }),
      );
      for (const item of out.Responses?.[table] ?? []) {
        found.set(`${String(item['PK'])}\u0000${String(item['SK'])}`, item);
      }
      pending = out.UnprocessedKeys?.[table]?.Keys ?? [];
    }
    return keys.map((k) => this.live(found.get(`${k.PK}\u0000${k.SK}`)));
  }

  async query(q: Parameters<Db['query']>[0]): ReturnType<Db['query']> {
    if (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > MAX_QUERY_LIMIT) {
      throw new RangeError('ValidationException: limit must be an integer from 1 to 1000');
    }
    if (q.pk === '') throw new TypeError('ValidationException: empty partition key value');
    const attrs = this.keyAttributes(q.index);
    if (q.skBeginsWith !== undefined && attrs.sk === undefined) {
      throw new TypeError('ValidationException: the index has no sort key');
    }
    const b = new ExpressionBuilder();
    let keyCondition = `${b.name(attrs.pk)} = ${b.value(q.pk)}`;
    if (q.skBeginsWith !== undefined && attrs.sk !== undefined) {
      keyCondition += ` AND begins_with(${b.name(attrs.sk)}, ${b.value(q.skBeginsWith)})`;
    }
    const out = await this.client.send(
      new QueryCommand({
        TableName: this.table(q.table),
        ...(q.index === undefined ? {} : { IndexName: this.indexNames[q.index] }),
        KeyConditionExpression: keyCondition,
        ...b.attributes(),
        ScanIndexForward: q.forward,
        Limit: q.limit,
        ...(q.startKey === undefined ? {} : { ExclusiveStartKey: { ...q.startKey } }),
        ...(q.consistent === true ? { ConsistentRead: true } : {}),
      }),
    );
    const items = (out.Items ?? []).filter((item) => !isExpired(item, this.nowMs()));
    return out.LastEvaluatedKey === undefined
      ? { items }
      : { items, lastKey: out.LastEvaluatedKey as unknown as Key };
  }

  async put(item: Item, cond?: Condition): Promise<void> {
    const b = new ExpressionBuilder();
    const condition = this.condition(cond, b);
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table('projects'),
          Item: { ...item },
          ...(condition === undefined ? {} : { ConditionExpression: condition }),
          ...b.attributes(),
        }),
      );
    } catch (error) {
      throw this.mapConditional(error);
    }
  }

  async update(key: Key, update: UpdateSpec, cond?: Condition): Promise<Item> {
    const b = new ExpressionBuilder();
    const updateExpression = compileUpdate(update.set, update.remove, b, update.add);
    const condition = this.condition(cond, b);
    try {
      const out = await this.client.send(
        new UpdateCommand({
          TableName: this.table(update.table),
          Key: { PK: key.PK, SK: key.SK },
          UpdateExpression: updateExpression,
          ...(condition === undefined ? {} : { ConditionExpression: condition }),
          ...b.attributes(),
          ReturnValues: 'ALL_NEW',
        }),
      );
      return out.Attributes ?? { ...key };
    } catch (error) {
      throw this.mapConditional(error);
    }
  }

  async delete(key: Key, opts?: { table?: TableName }): Promise<void> {
    await this.client.send(
      new DeleteCommand({
        TableName: this.table(opts?.table),
        Key: { PK: key.PK, SK: key.SK },
      }),
    );
  }

  async batchDelete(table: TableName, keys: Key[]): Promise<{ unprocessed: Key[] }> {
    if (keys.length === 0 || keys.length > MAX_BATCH_DELETE_KEYS) {
      throw new RangeError('ValidationException: BatchWriteItem takes 1 to 25 keys');
    }
    const name = this.table(table);
    const out = await this.client.send(
      new BatchWriteCommand({
        RequestItems: {
          [name]: keys.map((k) => ({ DeleteRequest: { Key: { PK: k.PK, SK: k.SK } } })),
        },
      }),
    );
    const unprocessed = (out.UnprocessedItems?.[name] ?? []).flatMap((request) => {
      const key = request.DeleteRequest?.Key;
      return key === undefined ? [] : [{ PK: String(key['PK']), SK: String(key['SK']) }];
    });
    return { unprocessed };
  }

  async transact(ops: TransactOp[]): Promise<void> {
    if (ops.length === 0 || ops.length > MAX_TRANSACT_ITEMS) {
      throw new RangeError('ValidationException: a transaction takes 1 to 100 operations');
    }
    try {
      await this.client.send(
        new TransactWriteCommand({ TransactItems: ops.map((op) => this.transactItem(op)) }),
      );
    } catch (error) {
      if (errorName(error) === 'TransactionCanceledException') {
        const reasons = (error as { CancellationReasons?: { Code?: string }[] })
          .CancellationReasons;
        throw new TransactionCanceled((reasons ?? []).map((r) => r.Code ?? 'None'));
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------

  private transactItem(
    op: TransactOp,
  ): NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>[number] {
    const b = new ExpressionBuilder();
    switch (op.kind) {
      case 'put': {
        const condition = this.condition(op.cond, b);
        return {
          Put: {
            TableName: this.table(op.table),
            Item: { ...op.item },
            ...(condition === undefined ? {} : { ConditionExpression: condition }),
            ...b.attributes(),
          },
        };
      }
      case 'update': {
        const updateExpression = compileUpdate(op.update.set, op.update.remove, b, op.update.add);
        const condition = this.condition(op.cond, b);
        return {
          Update: {
            TableName: this.table(op.update.table),
            Key: { PK: op.key.PK, SK: op.key.SK },
            UpdateExpression: updateExpression,
            ...(condition === undefined ? {} : { ConditionExpression: condition }),
            ...b.attributes(),
          },
        };
      }
      case 'delete': {
        const condition = this.condition(op.cond, b);
        return {
          Delete: {
            TableName: this.table(op.table),
            Key: { PK: op.key.PK, SK: op.key.SK },
            ...(condition === undefined ? {} : { ConditionExpression: condition }),
            ...b.attributes(),
          },
        };
      }
      case 'check': {
        const condition = this.condition(op.cond, b);
        if (condition === undefined) throw new TypeError('a check needs a condition');
        return {
          ConditionCheck: {
            TableName: this.table(op.table),
            Key: { PK: op.key.PK, SK: op.key.SK },
            ConditionExpression: condition,
            ...b.attributes(),
          },
        };
      }
    }
  }

  private table(table: TableName | undefined): string {
    return this.tableNames[table ?? 'projects'];
  }

  private nowMs(): number {
    return this.clock.now().getTime();
  }

  private condition(cond: Condition | undefined, b: ExpressionBuilder): string | undefined {
    return cond === undefined ? undefined : compileConditionWithTtl(cond, b, this.nowMs() / 1000);
  }

  /** The item, or `null` when absent or past its TTL. */
  private live(item: Item | undefined): Item | null {
    return item === undefined || isExpired(item, this.nowMs()) ? null : item;
  }

  private keyAttributes(index: IndexName | undefined): { pk: string; sk?: string } {
    switch (index) {
      case undefined:
        return { pk: 'PK', sk: 'SK' };
      case 'GSI1':
        return { pk: 'GSI1PK', sk: 'GSI1SK' };
      case 'MemberIndex':
        return { pk: 'MemberPK', sk: 'MemberSK' };
      case 'ProjectItemsIndex':
        return { pk: 'ProjectItemsPK' };
    }
  }

  private mapConditional(error: unknown): unknown {
    return errorName(error) === 'ConditionalCheckFailedException' ? new ConditionFailed() : error;
  }
}
