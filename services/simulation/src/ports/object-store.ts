// ObjectStore port: S3 reads, writes and presigned downloads. Keys come from the
// @simtj/contracts Key_Builder only.
export interface ObjectStore {
  get(key: string): Promise<Uint8Array | undefined>;
  /**
   * Opens the object as a byte stream without buffering it; `undefined` when absent. The caller
   * must consume or destroy the stream.
   */
  getStream(key: string): Promise<AsyncIterable<Uint8Array> | undefined>;
  /** Write once. Resolves `false` when the key already exists (immutable keys). */
  putIfAbsent(
    key: string,
    body: Uint8Array,
    contentType: string,
    metadata?: Readonly<Record<string, string>>,
  ): Promise<boolean>;
  delete(key: string): Promise<void>;
  presignGet(key: string, expiresInSeconds: number): Promise<{ url: string; expiresAt: string }>;
}
