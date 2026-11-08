import type { Condition, Item, Key, TableName, TransactOp, UpdateSpec } from './types.js';

/** Thrown by `put` and `update` when the condition fails. */
export class ConditionFailed extends Error {
  override readonly name = 'ConditionFailed';
}

/** Thrown by `transact` when the transaction is cancelled. */
export class TransactionCanceled extends Error {
  override readonly name = 'TransactionCanceled';
  constructor(readonly reasons: readonly string[]) {
    super('transaction canceled');
  }
}

/**
 * DynamoDB port. There is deliberately no scan method: every product flow uses
 * an explicit key or index query (17.2).
 */
export interface Db {
  get(key: Key, opts?: { consistent?: boolean; table?: TableName }): Promise<Item | null>;
  batchGet(keys: Key[], opts: { consistent: true }): Promise<(Item | null)[]>;
  query(q: {
    table?: TableName;
    index?: 'GSI1' | 'MemberIndex' | 'ProjectItemsIndex';
    pk: string;
    skBeginsWith?: string;
    forward: boolean;
    limit: number;
    startKey?: Key;
    consistent?: boolean;
  }): Promise<{ items: Item[]; lastKey?: Key }>;
  /** Throws `ConditionFailed`. */
  put(item: Item, cond?: Condition): Promise<void>;
  update(key: Key, update: UpdateSpec, cond?: Condition): Promise<Item>;
  delete(key: Key, opts?: { table?: TableName }): Promise<void>;
  /** At most 25 keys; used by the project-delete-worker only. */
  batchDelete(table: TableName, keys: Key[]): Promise<{ unprocessed: Key[] }>;
  /** Throws `TransactionCanceled`. */
  transact(ops: TransactOp[]): Promise<void>;
}
