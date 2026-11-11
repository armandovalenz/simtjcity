// LABELED FAKE — an in-memory MODEL of S3 object storage with `If-None-Match: *`
// semantics, injectable 412/409 outcomes and fault injection. Not S3.
import { canonicalJson } from '@simtj/contracts';
import { StoreUnavailableError, type BlobStore } from '../app/ports.js';

function settle<T>(fn: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(fn());
  });
}

export type BlobOp = 'get' | 'putIfAbsent' | 'deleteWritten';

export class InMemoryBlob implements BlobStore {
  readonly isFake = true as const;
  private readonly objects = new Map<string, Uint8Array>();
  private readonly faults = new Map<BlobOp, number>();
  private conflicts: (412 | 409)[] = [];
  /** Keys passed to `get`, in call order. */
  readonly getLog: string[] = [];
  readonly putLog: string[] = [];
  /** Correlation IDs passed to `putIfAbsent`, in call order. */
  readonly putMetaLog: string[] = [];
  readonly deleteLog: string[] = [];

  /** Seeds an object (test setup only). */
  seed(key: string, body: Uint8Array): void {
    this.objects.set(key, new Uint8Array(body));
  }

  /** The next `putIfAbsent` reports a 412 or a 409 (both mean `'exists'`); nothing is stored. */
  injectConflict(status: 412 | 409): void {
    this.conflicts.push(status);
  }

  failNext(op: BlobOp, times = 1): void {
    this.faults.set(op, times);
  }

  private maybeFail(op: BlobOp): void {
    const left = this.faults.get(op) ?? 0;
    if (left > 0) {
      this.faults.set(op, left - 1);
      throw new StoreUnavailableError('injected fault');
    }
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  snapshot(): string {
    const entries = [...this.objects.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, Buffer.from(v).toString('base64')]);
    return canonicalJson(entries);
  }

  get(key: string): Promise<Uint8Array | null> {
    return settle(() => {
      this.getLog.push(key);
      this.maybeFail('get');
      const found = this.objects.get(key);
      return found ? new Uint8Array(found) : null;
    });
  }

  putIfAbsent(
    key: string,
    body: Uint8Array,
    meta?: { correlationId: string },
  ): Promise<'written' | 'exists'> {
    return settle(() => {
      this.putLog.push(key);
      if (meta !== undefined) this.putMetaLog.push(meta.correlationId);
      this.maybeFail('putIfAbsent');
      const injected = this.conflicts.shift();
      if (injected !== undefined || this.objects.has(key)) return 'exists' as const;
      this.objects.set(key, new Uint8Array(body));
      return 'written' as const;
    });
  }

  deleteWritten(key: string): Promise<void> {
    return settle(() => {
      this.deleteLog.push(key);
      this.maybeFail('deleteWritten');
      this.objects.delete(key);
    });
  }
}
