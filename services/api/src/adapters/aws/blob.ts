import { tagAwsErrors } from '../../log/failure.js';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { KeyExists, type Blob } from '../../ports/blob.js';

const MAX_DELETE_KEYS = 1000;
const MAX_KEY_BYTES = 1024;

export interface AwsBlobOptions {
  readonly client: S3Client;
  /** `ARTIFACT_BUCKET` */
  readonly bucket: string;
}

function status(error: unknown): number | undefined {
  const meta = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata;
  return meta?.httpStatusCode;
}

function isMissing(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return status(error) === 404 || name === 'NoSuchKey' || name === 'NotFound';
}

function assertKey(key: string): void {
  if (key === '' || Buffer.byteLength(key, 'utf8') > MAX_KEY_BYTES) {
    throw new RangeError('InvalidKey: key must be 1 to 1024 bytes');
  }
}

/**
 * S3 adapter. Every write is conditional (`IfNoneMatch: '*'`, or `IfMatch` for a
 * takeover). Deletes name only keys, never a version, so a delete adds a delete
 * marker and earlier versions stay recoverable (29.13).
 */
export class AwsBlob implements Blob {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(options: AwsBlobOptions) {
    this.client = options.client;
    tagAwsErrors(options.client);
    this.bucket = options.bucket;
  }

  async putImmutable(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    opts?: { ifMatch?: string },
  ): Promise<{ etag: string }> {
    assertKey(key);
    try {
      const out = await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          ...(opts?.ifMatch === undefined ? { IfNoneMatch: '*' } : { IfMatch: opts.ifMatch }),
        }),
      );
      if (out.ETag === undefined) throw new Error('PutObject returned no ETag');
      return { etag: out.ETag };
    } catch (error) {
      const code = status(error);
      const name = error instanceof Error ? error.name : '';
      if (
        code === 412 ||
        code === 409 ||
        name === 'PreconditionFailed' ||
        name === 'ConditionalRequestConflict' ||
        // If-Match on an absent key: the memory adapter reports it as KeyExists too.
        (opts?.ifMatch !== undefined && isMissing(error))
      ) {
        throw new KeyExists();
      }
      throw error;
    }
  }

  async get(key: string): Promise<{ bytes: Uint8Array; etag: string; lastModified: Date } | null> {
    assertKey(key);
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (out.Body === undefined || out.ETag === undefined || out.LastModified === undefined) {
        throw new Error('GetObject returned an incomplete response');
      }
      return {
        bytes: await out.Body.transformToByteArray(),
        etag: out.ETag,
        lastModified: out.LastModified,
      };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async head(key: string): Promise<{ etag: string; bytes: number; lastModified: Date } | null> {
    assertKey(key);
    try {
      const out = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      if (out.ETag === undefined || out.LastModified === undefined) {
        throw new Error('HeadObject returned an incomplete response');
      }
      return { etag: out.ETag, bytes: out.ContentLength ?? 0, lastModified: out.LastModified };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async list(
    prefix: string,
    startAfter?: string,
  ): Promise<{ objects: { key: string; lastModified: Date }[]; next?: string }> {
    const out = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        ...(startAfter === undefined ? {} : { StartAfter: startAfter }),
      }),
    );
    const objects = (out.Contents ?? []).flatMap((o) =>
      o.Key === undefined ? [] : [{ key: o.Key, lastModified: o.LastModified ?? new Date(0) }],
    );
    const last = objects.at(-1);
    return out.IsTruncated === true && last !== undefined
      ? { objects, next: last.key }
      : { objects };
  }

  async delete(key: string): Promise<void> {
    assertKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deleteCurrent(keys: string[]): Promise<{ deleted: string[]; failed: string[] }> {
    if (keys.length === 0 || keys.length > MAX_DELETE_KEYS) {
      throw new RangeError('MalformedXML: DeleteObjects takes 1 to 1,000 keys');
    }
    for (const key of keys) assertKey(key);
    const out = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket,
        // Keys only: no VersionId, so S3 adds delete markers (29.13).
        Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: false },
      }),
    );
    const deleted = new Set(
      (out.Deleted ?? []).flatMap((d) => (d.Key === undefined ? [] : [d.Key])),
    );
    // A key that S3 reports neither way is not known to be deleted.
    return {
      deleted: keys.filter((k) => deleted.has(k)),
      failed: keys.filter((k) => !deleted.has(k)),
    };
  }

  presignGet(key: string, expiresInSeconds: 900): Promise<string> {
    assertKey(key);
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }
}
