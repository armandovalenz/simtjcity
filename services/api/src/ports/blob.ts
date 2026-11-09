/** Thrown by `putImmutable` when the key already exists. */
export class KeyExists extends Error {
  override readonly name = 'KeyExists';
}

export interface Blob {
  /** Throws `KeyExists`. */
  putImmutable(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    opts?: { ifMatch?: string },
  ): Promise<{ etag: string }>;
  get(key: string): Promise<{ bytes: Uint8Array; etag: string; lastModified: Date } | null>;
  head(key: string): Promise<{ etag: string; bytes: number; lastModified: Date } | null>;
  list(
    prefix: string,
    startAfter?: string,
  ): Promise<{ objects: { key: string; lastModified: Date }[]; next?: string }>;
  delete(key: string): Promise<void>;
  /** DeleteObjects, at most 1,000 keys, never a VersionId (29.13). */
  deleteCurrent(keys: string[]): Promise<{ deleted: string[]; failed: string[] }>;
  presignGet(key: string, expiresInSeconds: 900): Promise<string>;
}
