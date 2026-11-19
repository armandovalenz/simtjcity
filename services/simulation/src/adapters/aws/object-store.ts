// S3 ObjectStore adapter. A write is conditional (`If-None-Match: *`), so an immutable key is
// never overwritten; a presigned GET uses the SDK presigner with the caller's expiry.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Clock } from '../../ports/clock.js';
import type { ObjectStore } from '../../ports/object-store.js';

export interface AwsObjectStoreOptions {
  readonly client: S3Client;
  readonly bucket: string;
  readonly clock: Clock;
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : '');
const statusOf = (error: unknown): number | undefined =>
  (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

export class AwsObjectStore implements ObjectStore {
  constructor(private readonly options: AwsObjectStoreOptions) {}

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      const out = await this.options.client.send(
        new GetObjectCommand({ Bucket: this.options.bucket, Key: key }),
      );
      return out.Body === undefined ? undefined : await out.Body.transformToByteArray();
    } catch (error) {
      if (errorName(error) === 'NoSuchKey' || statusOf(error) === 404) return undefined;
      throw error;
    }
  }

  async getStream(key: string): Promise<AsyncIterable<Uint8Array> | undefined> {
    try {
      const out = await this.options.client.send(
        new GetObjectCommand({ Bucket: this.options.bucket, Key: key }),
      );
      // On Node the SDK Body is an IncomingMessage (a Readable), which is async iterable.
      return out.Body === undefined
        ? undefined
        : (out.Body as unknown as AsyncIterable<Uint8Array>);
    } catch (error) {
      if (errorName(error) === 'NoSuchKey' || statusOf(error) === 404) return undefined;
      throw error;
    }
  }

  async putIfAbsent(
    key: string,
    body: Uint8Array,
    contentType: string,
    metadata?: Readonly<Record<string, string>>,
  ): Promise<boolean> {
    try {
      await this.options.client.send(
        new PutObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          IfNoneMatch: '*',
          ...(metadata === undefined ? {} : { Metadata: { ...metadata } }),
        }),
      );
      return true;
    } catch (error) {
      if (errorName(error) === 'PreconditionFailed' || statusOf(error) === 412) return false;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.options.client.send(
      new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }),
    );
  }

  async presignGet(
    key: string,
    expiresInSeconds: number,
  ): Promise<{ url: string; expiresAt: string }> {
    const url = await getSignedUrl(
      this.options.client,
      new GetObjectCommand({ Bucket: this.options.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
    return {
      url,
      expiresAt: new Date(this.options.clock.nowMs() + expiresInSeconds * 1000).toISOString(),
    };
  }
}
