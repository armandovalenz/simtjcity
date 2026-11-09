// In-memory Db adapter with the same conditional semantics as the DynamoDB adapter:
// a failed condition changes nothing and reports the old image, a cancelled
// transaction changes nothing and reports one reason per write.
import type {
  Db,
  DbItem,
  DbKey,
  DbQuery,
  DbUpdate,
  DbWrite,
  DbWriteResult,
} from '../../ports/db.js';
import { INDEX_KEYS, tableOf } from '../table-routing.js';

type Mutable = Record<string, unknown>;
const DEFAULT_QUERY_LIMIT = 1000;

const slot = (key: DbKey): string => `${tableOf(key.PK)}\u0000${key.PK}\u0000${key.SK}`;

function equalValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `undefined` in `ifEquals` means "the attribute must not exist". */
function equalsHold(
  item: Mutable | undefined,
  ifEquals: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (ifEquals === undefined) return true;
  for (const [name, expected] of Object.entries(ifEquals)) {
    if (expected === undefined) {
      if (item !== undefined && item[name] !== undefined) return false;
    } else if (item === undefined || !equalValue(item[name], expected)) return false;
  }
  return true;
}

/** Each named attribute is absent or different from the given value. */
function differsHold(
  item: Mutable,
  unlessEquals: Readonly<Record<string, unknown>> | undefined,
): boolean {
  return Object.entries(unlessEquals ?? {}).every(
    ([name, value]) => item[name] === undefined || !equalValue(item[name], value),
  );
}
function updateHolds(item: Mutable | undefined, update: DbUpdate): boolean {
  if (update.ifAttributeNotExists === true && item !== undefined) return false;
  if (update.ifBelow !== undefined) {
    const current = item?.[update.ifBelow.attribute];
    if (current !== undefined && !(typeof current === 'number' && current < update.ifBelow.limit)) {
      return false;
    }
  }
  if (update.ifNotIn !== undefined) {
    if (item === undefined) return false;
    const current: unknown = item[update.ifNotIn.attribute];
    if (update.ifNotIn.values.some((v) => equalValue(v, current))) return false;
  }
  const named = update.ifEquals !== undefined && Object.keys(update.ifEquals).length > 0;
  if (named && item === undefined) return false;
  return equalsHold(item, update.ifEquals);
}

function applyUpdate(item: Mutable | undefined, update: DbUpdate): Mutable {
  const next: Mutable = item === undefined ? { PK: update.key.PK, SK: update.key.SK } : item;
  for (const [name, value] of Object.entries(update.set ?? {})) {
    if (value !== undefined) next[name] = structuredClone(value);
  }
  for (const [name, delta] of Object.entries(update.add ?? {})) {
    const current = next[name];
    if (current !== undefined && typeof current !== 'number') {
      throw new TypeError('ValidationException: ADD needs a number attribute');
    }
    next[name] = (current ?? 0) + delta;
  }
  for (const name of update.remove ?? []) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete next[name];
  }
  return next;
}

const clone = (item: Mutable | undefined): DbItem | undefined =>
  item === undefined ? undefined : structuredClone(item);

export class MemoryDb implements Db {
  private readonly items = new Map<string, Mutable>();

  getItem(key: DbKey): Promise<DbItem | undefined> {
    return Promise.resolve(clone(this.items.get(slot(key))));
  }

  putItem(item: DbItem, opts?: { ifNotExists?: boolean }): Promise<boolean> {
    const key = this.keyOf(item);
    if (opts?.ifNotExists === true && this.items.has(slot(key))) return Promise.resolve(false);
    this.items.set(slot(key), structuredClone(item));
    return Promise.resolve(true);
  }

  updateItem(update: DbUpdate): Promise<DbWriteResult> {
    const existing = this.items.get(slot(update.key));
    if (!updateHolds(existing, update)) {
      const old = clone(existing);
      return Promise.resolve(
        old === undefined
          ? { ok: false, reason: 'CONDITION_FAILED' }
          : { ok: false, reason: 'CONDITION_FAILED', old },
      );
    }
    this.items.set(slot(update.key), applyUpdate(structuredClone(existing), update));
    return Promise.resolve({ ok: true });
  }

  transactWrite(
    writes: readonly DbWrite[],
  ): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly reasons: readonly ('NONE' | 'CONDITION_FAILED' | 'OTHER')[] }
  > {
    const keys = writes.map((w) => this.keyOfWrite(w));
    if (writes.length === 0 || writes.length > 100) {
      return Promise.resolve({ ok: false, reasons: writes.map(() => 'OTHER' as const) });
    }
    // One item may appear once in a DynamoDB transaction.
    if (new Set(keys.map(slot)).size !== keys.length) {
      return Promise.resolve({ ok: false, reasons: writes.map(() => 'OTHER' as const) });
    }
    const reasons = writes.map((write, index): 'NONE' | 'CONDITION_FAILED' => {
      const current = this.items.get(slot(keys[index] as DbKey));
      if (write.kind === 'put') {
        if (write.ifNotExists === true && current !== undefined) return 'CONDITION_FAILED';
        if (write.ifExpiredBefore !== undefined && current !== undefined) {
          const expiresAt = current['expiresAt'];
          if (!(typeof expiresAt === 'number' && expiresAt < write.ifExpiredBefore)) {
            return 'CONDITION_FAILED';
          }
        }
        return 'NONE';
      }
      if (write.kind === 'update')
        return updateHolds(current, write.update) ? 'NONE' : 'CONDITION_FAILED';
      return current !== undefined &&
        equalsHold(current, write.ifEquals) &&
        differsHold(current, write.unlessEquals)
        ? 'NONE'
        : 'CONDITION_FAILED';
    });
    if (reasons.some((r) => r !== 'NONE')) return Promise.resolve({ ok: false, reasons });
    writes.forEach((write, index) => {
      const key = keys[index] as DbKey;
      if (write.kind === 'put') this.items.set(slot(key), structuredClone(write.item));
      else if (write.kind === 'update') {
        this.items.set(
          slot(key),
          applyUpdate(structuredClone(this.items.get(slot(key))), write.update),
        );
      }
    });
    return Promise.resolve({ ok: true });
  }

  query(q: DbQuery): Promise<{ readonly items: readonly DbItem[]; readonly cursor?: string }> {
    const index = q.index === undefined ? undefined : INDEX_KEYS[q.index];
    if (q.index !== undefined && index === undefined) {
      return Promise.reject(new RangeError('ValidationException: unknown index'));
    }
    const table = q.index === undefined ? tableOf(q.pk) : 'simulations';
    const hashName = index?.hash ?? 'PK';
    const rangeName = index === undefined ? 'SK' : index.range;
    const matches = [...this.items.entries()]
      .filter(([s, item]) => s.startsWith(`${table}\u0000`) && item[hashName] === q.pk)
      .map(([, item]) => item)
      .filter((item) => {
        if (q.skPrefix === undefined) return true;
        const sortValue = rangeName === undefined ? undefined : item[rangeName];
        return typeof sortValue === 'string' && sortValue.startsWith(q.skPrefix);
      });
    const order = (item: Mutable): string =>
      JSON.stringify([
        typeof item[rangeName ?? ''] === 'string' ? (item[rangeName ?? ''] as string) : '',
        String(item['PK']),
        String(item['SK']),
      ]);
    const forward = q.forward !== false;
    matches.sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      if (x === y) return 0;
      return (x < y ? -1 : 1) * (forward ? 1 : -1);
    });
    let start = 0;
    if (q.cursor !== undefined) {
      const after = Buffer.from(q.cursor, 'base64url').toString('utf8');
      start = matches.findIndex((item) => (forward ? order(item) > after : order(item) < after));
      if (start < 0) start = matches.length;
    }
    const limit = q.limit ?? DEFAULT_QUERY_LIMIT;
    const page = matches.slice(start, start + limit);
    const more = start + limit < matches.length;
    const last = page[page.length - 1];
    return Promise.resolve({
      items: page.map((item) => structuredClone(item)),
      ...(more && last !== undefined
        ? { cursor: Buffer.from(order(last), 'utf8').toString('base64url') }
        : {}),
    });
  }

  private keyOf(item: DbItem): DbKey {
    const { PK, SK } = item as { PK?: unknown; SK?: unknown };
    if (typeof PK !== 'string' || typeof SK !== 'string') {
      throw new TypeError('ValidationException: an item needs string PK and SK');
    }
    return { PK, SK };
  }

  private keyOfWrite(write: DbWrite): DbKey {
    if (write.kind === 'put') return this.keyOf(write.item);
    if (write.kind === 'update') return write.update.key;
    return write.key;
  }
}
