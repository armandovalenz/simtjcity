// BlobStore over @aws-sdk/client-s3 (Requirements 6.3, 6.6, 6.7, 12.6). `putIfAbsent` uses
// `If-None-Match: *`; a 412 or a 409 `ConditionalRequestConflict` both mean the object
// already exists. `deleteWritten` refuses any key outside the comparison result pattern.
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { parseKey } from '@simtj/contracts';
import { StoreUnavailableError, type BlobStore } from '../app/ports.js';
import type { RequestScope } from './scope.js';

/** The slice of `S3Client` this adapter uses; tests inject a stub. */
export interface S3Sender {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}

export interface S3BlobConfig {
  client: S3Sender;
  bucket: string;
  scope: RequestScope;
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const meta = (error as { $metadata?: { httpStatusCode?: number } }).$metadata;
  return meta?.httpStatusCode;
}
function nameOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null
    ? (error as { name?: string }).name
    : undefined;
}

export function isComparisonResultKey(key: string): boolean {
  return parseKey(key)?.kind === 'comparisonResult';
}

export class S3BlobStore implements BlobStore {
  constructor(private readonly config: S3BlobConfig) {}

  private options(): { abortSignal?: AbortSignal } {
    const signal = this.config.scope.signal;
    return signal === undefined ? {} : { abortSignal: signal };
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const out = (await this.config.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
        this.options(),
      )) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
      if (out.Body === undefined) return null;
      return await out.Body.transformToByteArray();
    } catch (error) {
      if (nameOf(error) === 'NoSuchKey' || statusOf(error) === 404) return null;
      throw new StoreUnavailableError();
    }
  }

  async putIfAbsent(
    key: string,
    body: Uint8Array,
    meta: { correlationId: string },
  ): Promise<'written' | 'exists'> {
    try {
      await this.config.client.send(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Body: body,
          ContentType: 'application/json',
          IfNoneMatch: '*',
          Metadata: { 'correlation-id': meta.correlationId },
        }),
        this.options(),
      );
      return 'written';
    } catch (error) {
      const status = statusOf(error);
      const name = nameOf(error);
      if (
        status === 412 ||
        status === 409 ||
        name === 'PreconditionFailed' ||
        name === 'ConditionalRequestConflict'
      ) {
        return 'exists';
      }
      throw new StoreUnavailableError();
    }
  }

  async deleteWritten(key: string): Promise<void> {
    if (!isComparisonResultKey(key)) {
      throw new StoreUnavailableError('refused: not a comparison result key');
    }
    try {
      await this.config.client.send(
        new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
        this.options(),
      );
    } catch {
      throw new StoreUnavailableError();
    }
  }
}
