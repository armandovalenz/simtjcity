// DynamoDB adapter over lib-dynamodb. No Scan: every read is a key read or a Query.
// Failed conditions return the old image (ReturnValuesOnConditionCheckFailure:
// ALL_OLD); a cancelled transaction reports one reason per write.
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type {
  Db,
  DbItem,
  DbKey,
  DbQuery,
  DbUpdate,
  DbWrite,
  DbWriteResult,
} from '../../ports/db.js';
import { INDEX_KEYS, tableOf, type TableName } from '../table-routing.js';

export interface AwsDbOptions {
  readonly client: DynamoDBDocumentClient;
  /** `PROJECTS_TABLE` */
  readonly projectsTable: string;
  /** `SIMULATIONS_TABLE` */
  readonly simulationsTable: string;
}

const MAX_TRANSACT_ITEMS = 100;
const ALL_OLD = 'ALL_OLD' as const;

/** Builds `#n0`/`:v0` placeholders so attribute names and values are never interpolated. */
class Expr {
  readonly names: Record<string, string> = {};
  readonly values: Record<string, unknown> = {};
  private n = 0;
  name(attribute: string): string {
    for (const [placeholder, existing] of Object.entries(this.names)) {
      if (existing === attribute) return placeholder;
    }
    const placeholder = `#n${String(this.n++)}`;
    this.names[placeholder] = attribute;
    return placeholder;
  }
  value(value: unknown): string {
    const placeholder = `:v${String(this.n++)}`;
    this.values[placeholder] = value;
    return placeholder;
  }
  attrs(): {
    ExpressionAttributeNames?: Record<string, string>;
    ExpressionAttributeValues?: Record<string, unknown>;
  } {
    return {
      ...(Object.keys(this.names).length > 0 ? { ExpressionAttributeNames: this.names } : {}),
      ...(Object.keys(this.values).length > 0 ? { ExpressionAttributeValues: this.values } : {}),
    };
  }
}

function conditionOf(
  e: Expr,
  parts: {
    ifEquals?: Readonly<Record<string, unknown>> | undefined;
    ifAttributeNotExists?: boolean | undefined;
    requireExists?: boolean;
    ifBelow?: Readonly<{ attribute: string; limit: number }> | undefined;
    unlessEquals?: Readonly<Record<string, unknown>> | undefined;
    ifExpiredBefore?: number | undefined;
    ifNotIn?: Readonly<{ attribute: string; values: readonly string[] }> | undefined;
  },
): string | undefined {
  const clauses: string[] = [];
  if (parts.ifExpiredBefore !== undefined) {
    // No item, or an expired one (the idempotency record may be replaced after its TTL).
    clauses.push(
      `(attribute_not_exists(${e.name('PK')}) OR ${e.name('expiresAt')} < ${e.value(parts.ifExpiredBefore)})`,
    );
  }
  if (parts.ifAttributeNotExists === true) clauses.push(`attribute_not_exists(${e.name('PK')})`);
  const equals = Object.entries(parts.ifEquals ?? {});
  if (parts.requireExists === true || equals.length > 0 || parts.ifNotIn !== undefined) {
    if (parts.ifAttributeNotExists !== true) clauses.push(`attribute_exists(${e.name('PK')})`);
  }
  for (const [attribute, expected] of equals) {
    // `undefined` means "the attribute must not exist" (same rule as the memory adapter).
    clauses.push(
      expected === undefined
        ? `attribute_not_exists(${e.name(attribute)})`
        : `${e.name(attribute)} = ${e.value(expected)}`,
    );
  }
  if (parts.ifNotIn !== undefined && parts.ifNotIn.values.length > 0) {
    const name = e.name(parts.ifNotIn.attribute);
    const values = parts.ifNotIn.values.map((v) => e.value(v)).join(', ');
    clauses.push(`NOT (${name} IN (${values}))`);
  }
  if (parts.ifBelow !== undefined) {
    const name = e.name(parts.ifBelow.attribute);
    clauses.push(`(attribute_not_exists(${name}) OR ${name} < ${e.value(parts.ifBelow.limit)})`);
  }
  for (const [attribute, value] of Object.entries(parts.unlessEquals ?? {})) {
    const name = e.name(attribute);
    clauses.push(`(attribute_not_exists(${name}) OR ${name} <> ${e.value(value)})`);
  }
  return clauses.length === 0 ? undefined : clauses.join(' AND ');
}

function updateExpression(e: Expr, update: DbUpdate): string {
  const sections: string[] = [];
  const sets = Object.entries(update.set ?? {}).filter(([, v]) => v !== undefined);
  if (sets.length > 0) {
    sections.push(`SET ${sets.map(([k, v]) => `${e.name(k)} = ${e.value(v)}`).join(', ')}`);
  }
  const adds = Object.entries(update.add ?? {});
  if (adds.length > 0) {
    sections.push(`ADD ${adds.map(([k, v]) => `${e.name(k)} ${e.value(v)}`).join(', ')}`);
  }
  const removes = update.remove ?? [];
  if (removes.length > 0) sections.push(`REMOVE ${removes.map((k) => e.name(k)).join(', ')}`);
  return sections.join(' ');
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : '';
}

export class AwsDb implements Db {
  private readonly client: DynamoDBDocumentClient;
  private readonly tables: Readonly<Record<TableName, string>>;

  constructor(options: AwsDbOptions) {
    this.client = options.client;
    this.tables = { projects: options.projectsTable, simulations: options.simulationsTable };
  }

  async getItem(key: DbKey, opts?: { consistent?: boolean }): Promise<DbItem | undefined> {
    const out = await this.client.send(
      new GetCommand({
        TableName: this.tables[tableOf(key.PK)],
        Key: { PK: key.PK, SK: key.SK },
        ConsistentRead: opts?.consistent === true,
      }),
    );
    return out.Item;
  }

  async putItem(item: DbItem, opts?: { ifNotExists?: boolean }): Promise<boolean> {
    const pk = this.pkOf(item);
    const e = new Expr();
    const condition = conditionOf(e, { ifAttributeNotExists: opts?.ifNotExists });
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tables[tableOf(pk)],
          Item: { ...item },
          ...(condition === undefined ? {} : { ConditionExpression: condition, ...e.attrs() }),
        }),
      );
      return true;
    } catch (error) {
      if (errorName(error) === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  }

  async updateItem(update: DbUpdate): Promise<DbWriteResult> {
    const e = new Expr();
    const expression = updateExpression(e, update);
    if (expression === '') throw new RangeError('ValidationException: empty update');
    const condition = conditionOf(e, update);
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables[tableOf(update.key.PK)],
          Key: { PK: update.key.PK, SK: update.key.SK },
          UpdateExpression: expression,
          ...(condition === undefined ? {} : { ConditionExpression: condition }),
          ...e.attrs(),
          ReturnValuesOnConditionCheckFailure: ALL_OLD,
        }),
      );
      return { ok: true };
    } catch (error) {
      if (errorName(error) !== 'ConditionalCheckFailedException') throw error;
      const old = await this.oldImage(error, update.key);
      return old === undefined
        ? { ok: false, reason: 'CONDITION_FAILED' }
        : { ok: false, reason: 'CONDITION_FAILED', old };
    }
  }

  async transactWrite(
    writes: readonly DbWrite[],
  ): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly reasons: readonly ('NONE' | 'CONDITION_FAILED' | 'OTHER')[] }
  > {
    if (writes.length === 0 || writes.length > MAX_TRANSACT_ITEMS) {
      throw new RangeError('ValidationException: TransactWriteItems takes 1 to 100 writes');
    }
    try {
      await this.client.send(
        new TransactWriteCommand({ TransactItems: writes.map((w) => this.transactItem(w)) }),
      );
      return { ok: true };
    } catch (error) {
      if (errorName(error) !== 'TransactionCanceledException') throw error;
      const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
      return {
        ok: false,
        reasons: writes.map((_, i) => {
          const code = reasons?.[i]?.Code;
          if (code === 'None') return 'NONE';
          return code === 'ConditionalCheckFailed' ? 'CONDITION_FAILED' : 'OTHER';
        }),
      };
    }
  }

  async query(
    q: DbQuery,
  ): Promise<{ readonly items: readonly DbItem[]; readonly cursor?: string }> {
    const index = q.index === undefined ? undefined : INDEX_KEYS[q.index];
    if (q.index !== undefined && index === undefined) {
      throw new RangeError('ValidationException: unknown index');
    }
    const e = new Expr();
    const hashName = index?.hash ?? 'PK';
    const rangeName = index === undefined ? 'SK' : index.range;
    let key = `${e.name(hashName)} = ${e.value(q.pk)}`;
    if (q.skPrefix !== undefined) {
      if (rangeName === undefined)
        throw new RangeError('ValidationException: index has no sort key');
      key += ` AND begins_with(${e.name(rangeName)}, ${e.value(q.skPrefix)})`;
    }
    const out = await this.client.send(
      new QueryCommand({
        TableName: this.tables[q.index === undefined ? tableOf(q.pk) : 'simulations'],
        ...(q.index === undefined ? {} : { IndexName: q.index }),
        KeyConditionExpression: key,
        ...e.attrs(),
        ScanIndexForward: q.forward !== false,
        ...(q.limit === undefined ? {} : { Limit: q.limit }),
        ...(q.cursor === undefined
          ? {}
          : {
              ExclusiveStartKey: JSON.parse(
                Buffer.from(q.cursor, 'base64url').toString('utf8'),
              ) as Record<string, unknown>,
            }),
      }),
    );
    return {
      items: out.Items ?? [],
      ...(out.LastEvaluatedKey === undefined
        ? {}
        : {
            cursor: Buffer.from(JSON.stringify(out.LastEvaluatedKey), 'utf8').toString('base64url'),
          }),
    };
  }

  private transactItem(
    write: DbWrite,
  ): NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>[number] {
    const e = new Expr();
    if (write.kind === 'put') {
      const condition = conditionOf(e, {
        ifAttributeNotExists: write.ifNotExists,
        ifExpiredBefore: write.ifExpiredBefore,
      });
      return {
        Put: {
          TableName: this.tables[tableOf(this.pkOf(write.item))],
          Item: { ...write.item },
          ...(condition === undefined ? {} : { ConditionExpression: condition, ...e.attrs() }),
          ReturnValuesOnConditionCheckFailure: ALL_OLD,
        },
      };
    }
    if (write.kind === 'update') {
      const expression = updateExpression(e, write.update);
      const condition = conditionOf(e, write.update);
      return {
        Update: {
          TableName: this.tables[tableOf(write.update.key.PK)],
          Key: { PK: write.update.key.PK, SK: write.update.key.SK },
          UpdateExpression: expression,
          ...(condition === undefined ? {} : { ConditionExpression: condition }),
          ...e.attrs(),
          ReturnValuesOnConditionCheckFailure: ALL_OLD,
        },
      };
    }
    const condition = conditionOf(e, {
      ifEquals: write.ifEquals,
      unlessEquals: write.unlessEquals,
      requireExists: true,
    });
    return {
      ConditionCheck: {
        TableName: this.tables[tableOf(write.key.PK)],
        Key: { PK: write.key.PK, SK: write.key.SK },
        ConditionExpression: condition ?? `attribute_exists(${e.name('PK')})`,
        ...e.attrs(),
        ReturnValuesOnConditionCheckFailure: ALL_OLD,
      },
    };
  }

  /** The old image from the exception when usable, else one consistent read. */
  private async oldImage(error: unknown, key: DbKey): Promise<DbItem | undefined> {
    const item = (error as { Item?: Record<string, unknown> }).Item;
    if (item !== undefined && typeof item['PK'] === 'string') return item;
    return this.getItem(key, { consistent: true });
  }

  private pkOf(item: DbItem): string {
    const pk = (item as { PK?: unknown }).PK;
    if (typeof pk !== 'string')
      throw new TypeError('ValidationException: an item needs a string PK');
    return pk;
  }
}
