import { createHash } from 'node:crypto';
import { KeyExists, type Blob } from '../../ports/blob.js';
import type { Clock } from '../../ports/services.js';

const MAX_KEY_BYTES = 1024;
const MAX_DELETE_KEYS = 1000;
const DEFAULT_LIST_PAGE_SIZE = 1000;

/** One stored version of an object, or a delete marker. */
export interface BlobVersion {
  readonly versionId: string;
  readonly deleteMarker: boolean;
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly etag: string;
  readonly lastModified: Date;
}

export interface MemoryBlobOptions {
  readonly clock: Clock;
  /** `list` page size; S3 uses 1,000. Lower it to test paging. */
  readonly listPageSize?: number;
}

function etagOf(bytes: Uint8Array): string {
  return `"${createHash('md5').update(bytes).digest('hex')}"`;
}

function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function assertKey(key: string): void {
  if (key === '' || Buffer.byteLength(key, 'utf8') > MAX_KEY_BYTES) {
    throw new RangeError('InvalidKey: key must be 1 to 1024 bytes');
  }
}

/**
 * In-memory versioned bucket. `putImmutable` implements `If-None-Match: *` and
 * `If-Match`; `delete` and `deleteCurrent` add a delete marker and never take a
 * version ID, so earlier versions stay as noncurrent versions (29.13).
 */
export class MemoryBlob implements Blob {
  private readonly clock: Clock;
  private readonly pageSize: number;
  /** Versions per key, oldest first. The last entry is the current one. */
  private readonly objects = new Map<string, BlobVersion[]>();
  private versionCounter = 0;
  private readonly undeletable = new Set<string>();

  constructor(options: MemoryBlobOptions) {
    this.clock = options.clock;
    this.pageSize = options.listPageSize ?? DEFAULT_LIST_PAGE_SIZE;
  }

  // ---------------------------------------------------------------------------
  // Test inspection and fault hooks (not part of the Blob port)
  // ---------------------------------------------------------------------------

  /** Keys with a current (non-delete-marker) object, in key order. */
  currentKeys(): string[] {
    return [...this.objects.keys()].filter((k) => this.current(k) !== undefined).sort(compareUtf8);
  }

  /** All versions of a key, newest first, delete markers included. */
  versionsOf(key: string): readonly BlobVersion[] {
    return [...(this.objects.get(key) ?? [])].reverse();
  }

  /** Versions that are neither current nor delete markers, across the bucket. */
  noncurrentVersionCount(): number {
    let count = 0;
    for (const versions of this.objects.values()) {
      count += versions.slice(0, -1).filter((v) => !v.deleteMarker).length;
    }
    return count;
  }

  /** Makes `deleteCurrent` report these keys as failed (a partial DeleteObjects error). */
  failDeletesFor(keys: Iterable<string>): void {
    this.undeletable.clear();
    for (const key of keys) this.undeletable.add(key);
  }

  // ---------------------------------------------------------------------------
  // Blob port
  // ---------------------------------------------------------------------------

  putImmutable(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    opts?: { ifMatch?: string },
  ): Promise<{ etag: string }> {
    return this.run(() => {
      assertKey(key);
      const current = this.current(key);
      if (opts?.ifMatch === undefined) {
        // If-None-Match: *
        if (current !== undefined) throw new KeyExists();
      } else if (current?.etag !== opts.ifMatch) {
        // If-Match failed (412), or the key is absent.
        throw new KeyExists();
      }
      const copy = Uint8Array.from(bytes);
      const version = this.newVersion(copy, contentType, false);
      this.push(key, version);
      return { etag: version.etag };
    });
  }

  get(key: string): Promise<{ bytes: Uint8Array; etag: string; lastModified: Date } | null> {
    return this.run(() => {
      assertKey(key);
      const v = this.current(key);
      return v === undefined
        ? null
        : { bytes: Uint8Array.from(v.bytes), etag: v.etag, lastModified: new Date(v.lastModified) };
    });
  }

  head(key: string): Promise<{ etag: string; bytes: number; lastModified: Date } | null> {
    return this.run(() => {
      assertKey(key);
      const v = this.current(key);
      return v === undefined
        ? null
        : { etag: v.etag, bytes: v.bytes.byteLength, lastModified: new Date(v.lastModified) };
    });
  }

  list(
    prefix: string,
    startAfter?: string,
  ): Promise<{ objects: { key: string; lastModified: Date }[]; next?: string }> {
    return this.run(() => {
      const matching = this.currentKeys().filter(
        (k) => k.startsWith(prefix) && (startAfter === undefined || compareUtf8(k, startAfter) > 0),
      );
      const page = matching.slice(0, this.pageSize);
      const objects = page.map((key) => ({
        key,
        lastModified: new Date(this.current(key)?.lastModified ?? 0),
      }));
      const last = page.at(-1);
      return matching.length > page.length && last !== undefined
        ? { objects, next: last }
        : { objects };
    });
  }

  delete(key: string): Promise<void> {
    return this.run(() => {
      assertKey(key);
      this.addDeleteMarker(key);
    });
  }

  deleteCurrent(keys: string[]): Promise<{ deleted: string[]; failed: string[] }> {
    return this.run(() => {
      if (keys.length === 0 || keys.length > MAX_DELETE_KEYS) {
        throw new RangeError('MalformedXML: DeleteObjects takes 1 to 1,000 keys');
      }
      const deleted: string[] = [];
      const failed: string[] = [];
      for (const key of keys) {
        assertKey(key);
        if (this.undeletable.has(key)) {
          failed.push(key);
        } else {
          this.addDeleteMarker(key);
          deleted.push(key);
        }
      }
      return { deleted, failed };
    });
  }

  presignGet(key: string, expiresInSeconds: 900): Promise<string> {
    return this.run(() => {
      assertKey(key);
      const expires = Math.floor(this.clock.now().getTime() / 1000) + expiresInSeconds;
      // Fake host and parameter names: never a real signature, so a log scan can
      // still tell a leaked presigned URL from test data.
      return `https://memory-bucket.invalid/${encodeURIComponent(key)}?X-Memory-Expires=${String(expires)}`;
    });
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private run<T>(body: () => T): Promise<T> {
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private current(key: string): BlobVersion | undefined {
    const latest = this.objects.get(key)?.at(-1);
    return latest === undefined || latest.deleteMarker ? undefined : latest;
  }

  private newVersion(bytes: Uint8Array, contentType: string, deleteMarker: boolean): BlobVersion {
    this.versionCounter += 1;
    return {
      versionId: `v${String(this.versionCounter)}`,
      deleteMarker,
      bytes,
      contentType,
      etag: deleteMarker ? '' : etagOf(bytes),
      lastModified: new Date(this.clock.now()),
    };
  }

  private push(key: string, version: BlobVersion): void {
    const versions = this.objects.get(key) ?? [];
    versions.push(version);
    this.objects.set(key, versions);
  }

  private addDeleteMarker(key: string): void {
    this.push(key, this.newVersion(new Uint8Array(0), '', true));
  }
}
