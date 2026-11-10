// Db decorator that appends every write to a CallLog. It wraps MemoryDb or AwsDb, so the
// DynamoDB Local properties see the same ordered log as the in-memory tests.
import type {
  Db,
  DbItem,
  DbKey,
  DbQuery,
  DbUpdate,
  DbWrite,
  DbWriteResult,
} from '../../ports/db.js';
import { CallLog } from './call-log.js';

export class RecordingDb implements Db {
  constructor(
    private readonly inner: Db,
    readonly log: CallLog,
  ) {}

  getItem(key: DbKey, opts?: { consistent?: boolean }): Promise<DbItem | undefined> {
    return this.inner.getItem(key, opts);
  }

  async putItem(item: DbItem, opts?: { ifNotExists?: boolean }): Promise<boolean> {
    const ok = await this.inner.putItem(item, opts);
    this.log.record({ kind: 'db.write', op: 'put', ok });
    return ok;
  }

  async updateItem(update: DbUpdate): Promise<DbWriteResult> {
    const result = await this.inner.updateItem(update);
    this.log.record({ kind: 'db.write', op: 'update', ok: result.ok });
    return result;
  }

  async transactWrite(writes: readonly DbWrite[]): ReturnType<Db['transactWrite']> {
    const result = await this.inner.transactWrite(writes);
    this.log.record({ kind: 'db.transact', ok: result.ok });
    return result;
  }

  query(q: DbQuery): ReturnType<Db['query']> {
    return this.inner.query(q);
  }
}
