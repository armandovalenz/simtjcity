import { isDeepStrictEqual } from 'node:util';
import { ConditionFailed, TransactionCanceled, type Db } from '../../ports/db.js';
import type { Clock } from '../../ports/services.js';
import type { Condition, Item, Key, TableName, TransactOp, UpdateSpec } from '../../ports/types.js';

/** DynamoDB's hard item limit. Metadata items are far smaller (MAX_METADATA_ITEM_BYTES). */
export const DYNAMODB_MAX_ITEM_BYTES = 400 * 1024;
const MAX_TRANSACT_ITEMS = 100;
const MAX_BATCH_GET_KEYS = 100;
const MAX_BATCH_DELETE_KEYS = 25;
const MAX_QUERY_LIMIT = 1000;
/** The TTL attribute of both tables (Idempotency_Record, Project_Deletion_Record). */
const TTL_ATTRIBUTE = 'expiresAt';

type IndexName = 'GSI1' | 'MemberIndex' | 'ProjectItemsIndex';

interface IndexDefinition {
  readonly pk: string;
  readonly sk?: string;
  readonly tables: readonly TableName[];
  /** Non-key attributes projected per table; `ALL` projects the whole item. */
  readonly projection: Readonly<Record<TableName, 'ALL' | readonly string[] | undefined>>;
}

// Attribute names and projections match infrastructure/cdk/lib/table-schema.ts.
const INDEXES: Readonly<Record<IndexName, IndexDefinition>> = {
  GSI1: {
    pk: 'GSI1PK',
    sk: 'GSI1SK',
    tables: ['projects', 'simulations'],
    projection: { projects: 'ALL', simulations: 'ALL' },
  },
  MemberIndex: {
    pk: 'MemberPK',
    sk: 'MemberSK',
    tables: ['projects'],
    projection: { projects: ['addedAt'], simulations: undefined },
  },
  ProjectItemsIndex: {
    pk: 'ProjectItemsPK',
    tables: ['projects', 'simulations'],
    projection: { projects: [], simulations: ['status'] },
  },
};

export interface MemoryDbOptions {
  readonly clock: Clock;
  /**
   * How long a write takes to show in `ProjectItemsIndex` (a real GSI is
   * eventually consistent). Default 0. Changeable with `setProjectItemsIndexLagMs`.
   */
  readonly projectItemsIndexLagMs?: number;
}

interface Versioned {
  readonly at: number;
  readonly item: Item | null;
}

function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function keyId(table: TableName, key: Key): string {
  return `${table}\u0000${key.PK}\u0000${key.SK}`;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function assertKey(key: Key): void {
  if (typeof key.PK !== 'string' || typeof key.SK !== 'string' || key.PK === '' || key.SK === '') {
    throw new TypeError('ValidationException: PK and SK must be non-empty strings');
  }
}

function assertItem(item: Item): Key {
  const { PK, SK } = item;
  if (typeof PK !== 'string' || typeof SK !== 'string' || PK === '' || SK === '') {
    throw new TypeError('ValidationException: item needs non-empty string PK and SK');
  }
  const bytes = Buffer.byteLength(JSON.stringify(item), 'utf8');
  if (bytes > DYNAMODB_MAX_ITEM_BYTES) {
    throw new RangeError('ValidationException: item size has exceeded the maximum allowed size');
  }
  return { PK, SK };
}

/** Evaluates the condition subset used by this spec against an item (absent = `undefined`). */
export function evaluateCondition(cond: Condition | undefined, item: Item | undefined): boolean {
  if (cond === undefined) return true;
  switch (cond.kind) {
    case 'attributeNotExists':
      return item?.[cond.attribute] === undefined;
    case 'attributeExists':
      return item?.[cond.attribute] !== undefined;
    case 'equals': {
      const actual = item?.[cond.attribute];
      return actual !== undefined && isDeepStrictEqual(actual, cond.value);
    }
    case 'in': {
      const actual = item?.[cond.attribute];
      return actual !== undefined && cond.values.some((v) => isDeepStrictEqual(actual, v));
    }
    case 'and':
      return cond.conditions.every((c) => evaluateCondition(c, item));
    case 'or':
      return cond.conditions.some((c) => evaluateCondition(c, item));
    case 'lessThan': {
      const actual = item?.[cond.attribute];
      return typeof actual === 'number' && actual < cond.value;
    }
  }
}

/**
 * In-memory DynamoDB with the conditional semantics this spec relies on. It has
 * two tables, `GSI1`, `MemberIndex` and an optionally lagging `ProjectItemsIndex`,
 * transactions with per-item cancellation reasons, and TTL where an expired item
 * counts as absent. There is no scan.
 */
export class MemoryDb implements Db {
  private readonly clock: Clock;
  private readonly tables: Readonly<Record<TableName, Map<string, Item>>> = {
    projects: new Map(),
    simulations: new Map(),
  };
  private readonly history = new Map<string, Versioned[]>();
  private lagMs: number;

  constructor(options: MemoryDbOptions) {
    this.clock = options.clock;
    this.lagMs = options.projectItemsIndexLagMs ?? 0;
  }

  setProjectItemsIndexLagMs(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('lag must be a non-negative number');
    this.lagMs = ms;
  }

  // ---------------------------------------------------------------------------
  // Test inspection (not part of the Db port)
  // ---------------------------------------------------------------------------

  /** Every live (non-expired) item of a table, in key order. */
  items(table: TableName = 'projects'): Item[] {
    const now = this.nowMs();
    return [...this.tables[table].values()]
      .filter((item) => !this.expired(item, now))
      .sort(
        (a, b) =>
          compareUtf8(String(a['PK']), String(b['PK'])) ||
          compareUtf8(String(a['SK']), String(b['SK'])),
      )
      .map(clone);
  }

  // ---------------------------------------------------------------------------
  // Db port
  // ---------------------------------------------------------------------------

  get(key: Key, opts?: { consistent?: boolean; table?: TableName }): Promise<Item | null> {
    return this.run(() => this.readClone(opts?.table ?? 'projects', key));
  }

  batchGet(keys: Key[]): Promise<(Item | null)[]> {
    return this.run(() => {
      if (keys.length === 0 || keys.length > MAX_BATCH_GET_KEYS) {
        throw new RangeError('ValidationException: BatchGetItem takes 1 to 100 keys');
      }
      const seen = new Set<string>();
      for (const key of keys) {
        assertKey(key);
        const id = keyId('projects', key);
        if (seen.has(id)) throw new TypeError('ValidationException: duplicate keys in batch');
        seen.add(id);
      }
      return keys.map((key) => this.readClone('projects', key));
    });
  }

  query(q: Parameters<Db['query']>[0]): ReturnType<Db['query']> {
    return this.run(() => this.queryNow(q));
  }

  put(item: Item, cond?: Condition): Promise<void> {
    return this.run(() => {
      const key = assertItem(item);
      if (!evaluateCondition(cond, this.read('projects', key))) throw new ConditionFailed();
      this.write('projects', key, clone(item));
    });
  }

  update(key: Key, update: UpdateSpec, cond?: Condition): Promise<Item> {
    return this.run(() => {
      assertKey(key);
      const table = update.table ?? 'projects';
      const existing = this.read(table, key);
      if (!evaluateCondition(cond, existing)) throw new ConditionFailed();
      const next = this.applyUpdate(key, existing, update);
      this.write(table, key, next);
      return clone(next);
    });
  }

  delete(key: Key, opts?: { table?: TableName }): Promise<void> {
    return this.run(() => {
      assertKey(key);
      this.remove(opts?.table ?? 'projects', key);
    });
  }

  batchDelete(table: TableName, keys: Key[]): Promise<{ unprocessed: Key[] }> {
    return this.run(() => {
      if (keys.length === 0 || keys.length > MAX_BATCH_DELETE_KEYS) {
        throw new RangeError('ValidationException: BatchWriteItem takes 1 to 25 keys');
      }
      for (const key of keys) {
        assertKey(key);
        this.remove(table, key);
      }
      return { unprocessed: [] };
    });
  }

  transact(ops: TransactOp[]): Promise<void> {
    return this.run(() => {
      this.transactNow(ops);
    });
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  /** Runs a synchronous body so its throws become rejections of the returned promise. */
  private run<T>(body: () => T): Promise<T> {
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private nowMs(): number {
    return this.clock.now().getTime();
  }

  private expired(item: Item, nowMs: number): boolean {
    const ttl = item[TTL_ATTRIBUTE];
    return typeof ttl === 'number' && ttl * 1000 < nowMs;
  }

  /** The live item, or `undefined` when absent or expired. Not a copy. */
  private read(table: TableName, key: Key): Item | undefined {
    const item = this.tables[table].get(keyId(table, key));
    if (item === undefined || this.expired(item, this.nowMs())) return undefined;
    return item;
  }

  private readClone(table: TableName, key: Key): Item | null {
    assertKey(key);
    const item = this.read(table, key);
    return item === undefined ? null : clone(item);
  }

  private write(table: TableName, key: Key, item: Item): void {
    assertItem(item);
    this.tables[table].set(keyId(table, key), item);
    this.record(table, key, item);
  }

  private remove(table: TableName, key: Key): void {
    if (this.tables[table].delete(keyId(table, key))) this.record(table, key, null);
  }

  private record(table: TableName, key: Key, item: Item | null): void {
    const id = keyId(table, key);
    const versions = this.history.get(id) ?? [];
    versions.push({ at: this.nowMs(), item: item === null ? null : clone(item) });
    this.history.set(id, versions);
  }

  private applyUpdate(key: Key, existing: Item | undefined, update: UpdateSpec): Item {
    const next: Record<string, unknown> =
      existing === undefined ? { ...key } : clone({ ...existing });
    const set = update.set ?? {};
    const remove = update.remove ?? [];
    const add = update.add ?? {};
    for (const name of [...Object.keys(set), ...remove, ...Object.keys(add)]) {
      if (name === 'PK' || name === 'SK') {
        throw new TypeError('ValidationException: cannot update a key attribute');
      }
    }
    for (const name of remove) {
      if (name in set) throw new TypeError('ValidationException: overlapping update paths');
      Reflect.deleteProperty(next, name);
    }
    for (const [name, value] of Object.entries(set)) {
      if (value === undefined)
        throw new TypeError('ValidationException: undefined attribute value');
      next[name] = clone(value);
    }
    for (const [name, amount] of Object.entries(add)) {
      if (name in set || remove.includes(name)) {
        throw new TypeError('ValidationException: overlapping update paths');
      }
      const current = next[name];
      if (current !== undefined && typeof current !== 'number') {
        throw new TypeError('ValidationException: ADD needs a number attribute');
      }
      next[name] = (current ?? 0) + amount;
    }
    return next;
  }

  private transactNow(ops: TransactOp[]): void {
    if (ops.length === 0 || ops.length > MAX_TRANSACT_ITEMS) {
      throw new RangeError('ValidationException: a transaction takes 1 to 100 operations');
    }
    const targets = ops.map((op) => {
      const table =
        op.kind === 'update' ? (op.update.table ?? 'projects') : (op.table ?? 'projects');
      const key = op.kind === 'put' ? assertItem(op.item) : op.key;
      assertKey(key);
      return { table, key };
    });
    const seen = new Set<string>();
    for (const t of targets) {
      const id = keyId(t.table, t.key);
      if (seen.has(id)) {
        throw new TypeError('ValidationException: transaction targets an item more than once');
      }
      seen.add(id);
    }

    const reasons = ops.map((op, i) => {
      const target = targets[i];
      if (target === undefined) throw new Error('unreachable');
      return evaluateCondition(op.cond, this.read(target.table, target.key))
        ? 'None'
        : 'ConditionalCheckFailed';
    });
    if (reasons.some((r) => r !== 'None')) throw new TransactionCanceled(reasons);

    // All conditions passed: compute every new state first, then commit.
    const pending = ops.map((op, i) => {
      const target = targets[i];
      if (target === undefined) throw new Error('unreachable');
      switch (op.kind) {
        case 'put':
          return { ...target, next: clone(op.item) };
        case 'update':
          return {
            ...target,
            next: this.applyUpdate(target.key, this.read(target.table, target.key), op.update),
          };
        case 'delete':
          return { ...target, next: null };
        case 'check':
          return { ...target, next: undefined };
      }
    });
    for (const p of pending) {
      if (p.next === undefined) continue;
      if (p.next === null) this.remove(p.table, p.key);
      else this.write(p.table, p.key, p.next);
    }
  }

  /** Items of a table as an index sees them: lagged for `ProjectItemsIndex`. */
  private indexSnapshot(table: TableName, index: IndexName): Item[] {
    const now = this.nowMs();
    if (index !== 'ProjectItemsIndex' || this.lagMs === 0) {
      return [...this.tables[table].values()].filter((item) => !this.expired(item, now));
    }
    const visibleBefore = now - this.lagMs;
    const result: Item[] = [];
    const prefix = `${table}\u0000`;
    for (const [id, versions] of this.history) {
      if (!id.startsWith(prefix)) continue;
      let visible: Versioned | undefined;
      for (const v of versions) if (v.at <= visibleBefore) visible = v;
      if (visible?.item != null && !this.expired(visible.item, now)) result.push(visible.item);
    }
    return result;
  }

  private queryNow(q: Parameters<Db['query']>[0]): { items: Item[]; lastKey?: Key } {
    const table = q.table ?? 'projects';
    if (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > MAX_QUERY_LIMIT) {
      throw new RangeError('ValidationException: limit must be an integer from 1 to 1000');
    }
    if (q.pk === '') throw new TypeError('ValidationException: empty partition key value');

    const index = q.index;
    if (index !== undefined) {
      const def = INDEXES[index];
      if (!def.tables.includes(table)) {
        throw new TypeError('ValidationException: the table does not have that index');
      }
      if (q.consistent === true) {
        throw new TypeError('ValidationException: consistent reads are not supported on indexes');
      }
      if (q.skBeginsWith !== undefined && def.sk === undefined) {
        throw new TypeError('ValidationException: the index has no sort key');
      }
    }

    interface Entry {
      readonly source: Item;
      readonly sk: string;
    }
    const pkAttr = index === undefined ? 'PK' : INDEXES[index].pk;
    const skAttr = index === undefined ? 'SK' : INDEXES[index].sk;
    const source =
      index === undefined
        ? [...this.tables[table].values()].filter((i) => !this.expired(i, this.nowMs()))
        : this.indexSnapshot(table, index);

    const entries: Entry[] = [];
    for (const item of source) {
      if (item[pkAttr] !== q.pk) continue;
      const sk = skAttr === undefined ? '' : item[skAttr];
      if (typeof sk !== 'string') continue; // sparse: missing or non-string index key
      if (q.skBeginsWith !== undefined && !sk.startsWith(q.skBeginsWith)) continue;
      entries.push({ source: item, sk });
    }
    const order = (a: Entry, b: Entry): number =>
      compareUtf8(a.sk, b.sk) ||
      compareUtf8(String(a.source['PK']), String(b.source['PK'])) ||
      compareUtf8(String(a.source['SK']), String(b.source['SK']));
    entries.sort(q.forward ? order : (a, b) => order(b, a));

    let start = 0;
    if (q.startKey !== undefined) {
      const startKey = { ...q.startKey } as Readonly<Record<string, unknown>>;
      const startSk = skAttr === undefined ? '' : startKey[skAttr];
      if (
        typeof startSk !== 'string' ||
        typeof startKey['PK'] !== 'string' ||
        typeof startKey['SK'] !== 'string'
      ) {
        throw new TypeError('ValidationException: invalid ExclusiveStartKey');
      }
      const marker: Entry = { source: { PK: startKey['PK'], SK: startKey['SK'] }, sk: startSk };
      const after = (e: Entry): boolean =>
        q.forward ? order(e, marker) > 0 : order(marker, e) > 0;
      start = entries.findIndex(after);
      if (start === -1) start = entries.length;
    }

    const page = entries.slice(start, start + q.limit);
    const more = start + q.limit < entries.length;
    const items = page.map((e) => this.project(table, index, e.source));
    const last = page.at(-1);
    if (!more || last === undefined) return { items };

    const lastKey: Record<string, unknown> = { PK: last.source['PK'], SK: last.source['SK'] };
    if (index !== undefined) {
      lastKey[pkAttr] = last.source[pkAttr];
      if (skAttr !== undefined) lastKey[skAttr] = last.source[skAttr];
    }
    return { items, lastKey: lastKey as unknown as Key };
  }

  private project(table: TableName, index: IndexName | undefined, item: Item): Item {
    if (index === undefined) return clone(item);
    const def = INDEXES[index];
    const projection = def.projection[table];
    if (projection === 'ALL') return clone(item);
    const keep = new Set([
      'PK',
      'SK',
      def.pk,
      ...(def.sk === undefined ? [] : [def.sk]),
      ...(projection ?? []),
    ]);
    return clone(Object.fromEntries(Object.entries(item).filter(([name]) => keep.has(name))));
  }
}
