import type { Clock } from '../../ports/clock.js';
import type { ObjectStore } from '../../ports/object-store.js';
import { CallLog } from './call-log.js';

export interface StoredObject {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/** In-memory ObjectStore with `If-None-Match: *` semantics and a write log. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, StoredObject>();
  /** Set to make `putIfAbsent` reject (S3 outage). */
  failPutWith: Error | undefined;
  /** Set to make `delete` reject. */
  failDeleteWith: Error | undefined;

  constructor(
    private readonly clock: Clock,
    readonly log: CallLog = new CallLog(),
  ) {}

  get(key: string): Promise<Uint8Array | undefined> {
    const found = this.objects.get(key);
    return Promise.resolve(found === undefined ? undefined : new Uint8Array(found.body));
  }

  /** Test hook: when set, every `getStream` calls it with the key and a close callback. */
  onStreamOpen: ((key: string) => () => void) | undefined;

  getStream(key: string): Promise<AsyncIterable<Uint8Array> | undefined> {
    const found = this.objects.get(key);
    if (found === undefined) return Promise.resolve(undefined);
    const body = found.body;
    const closed = this.onStreamOpen?.(key);
    const size = 16 * 1024;
    async function* iterate(): AsyncGenerator<Uint8Array> {
      try {
        for (let at = 0; at < body.length; at += size) {
          await Promise.resolve();
          yield body.slice(at, at + size);
        }
      } finally {
        closed?.();
      }
    }
    return Promise.resolve(iterate());
  }

  putIfAbsent(
    key: string,
    body: Uint8Array,
    contentType: string,
    metadata: Readonly<Record<string, string>> = {},
  ): Promise<boolean> {
    if (this.failPutWith !== undefined) return Promise.reject(this.failPutWith);
    const stored = !this.objects.has(key);
    if (stored) this.objects.set(key, { body: new Uint8Array(body), contentType, metadata });
    this.log.record({ kind: 's3.put', key, stored });
    return Promise.resolve(stored);
  }

  delete(key: string): Promise<void> {
    if (this.failDeleteWith !== undefined) return Promise.reject(this.failDeleteWith);
    this.objects.delete(key);
    this.log.record({ kind: 's3.delete', key });
    return Promise.resolve();
  }

  presignGet(key: string, expiresInSeconds: number): Promise<{ url: string; expiresAt: string }> {
    return Promise.resolve({
      url: `https://memory.invalid/${key}?expires=${String(expiresInSeconds)}`,
      expiresAt: new Date(this.clock.nowMs() + expiresInSeconds * 1000).toISOString(),
    });
  }

  /** Test helper: write without the log or the condition. */
  seed(key: string, body: Uint8Array | string, contentType = 'application/json'): void {
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    this.objects.set(key, { body: bytes, contentType, metadata: {} });
  }
}
