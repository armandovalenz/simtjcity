import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { KeyExists } from '../../ports/blob.js';
import { AwsBlob } from './blob.js';

// aws-sdk-client-mock only. The static credentials below are placeholders used to
// sign a URL locally; nothing is sent to AWS.
const s3 = mockClient(S3Client);

function makeBlob(): AwsBlob {
  return new AwsBlob({
    client: new S3Client({
      region: 'us-west-2',
      credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'placeholder-not-a-secret' },
    }),
    bucket: 'artifacts-test',
  });
}

const httpError = (name: string, httpStatusCode: number) =>
  Object.assign(new Error(name), { name, $metadata: { httpStatusCode } });

beforeEach(() => {
  s3.reset();
});

describe('AwsBlob.putImmutable', () => {
  it('sends IfNoneMatch "*" and no IfMatch on every immutable put', async () => {
    s3.on(PutObjectCommand).resolves({ ETag: '"abc"' });
    const out = await makeBlob().putImmutable(
      'projects/p/x.json',
      new Uint8Array([1, 2]),
      'application/json',
    );
    expect(out).toEqual({ etag: '"abc"' });
    const input = s3.commandCalls(PutObjectCommand)[0]?.args[0].input;
    expect(input).toMatchObject({
      Bucket: 'artifacts-test',
      Key: 'projects/p/x.json',
      ContentType: 'application/json',
      IfNoneMatch: '*',
    });
    expect(input?.IfMatch).toBeUndefined();
    expect(input?.Body).toEqual(new Uint8Array([1, 2]));
  });

  it('sends IfMatch and no IfNoneMatch for a takeover', async () => {
    s3.on(PutObjectCommand).resolves({ ETag: '"new"' });
    await makeBlob().putImmutable('k', new Uint8Array(), 'text/plain', { ifMatch: '"old"' });
    const input = s3.commandCalls(PutObjectCommand)[0]?.args[0].input;
    expect(input?.IfMatch).toBe('"old"');
    expect(input?.IfNoneMatch).toBeUndefined();
  });

  it.each([
    ['412 PreconditionFailed', httpError('PreconditionFailed', 412)],
    ['409 ConditionalRequestConflict', httpError('ConditionalRequestConflict', 409)],
    ['bare 412 status', Object.assign(new Error('x'), { $metadata: { httpStatusCode: 412 } })],
    ['bare 409 status', Object.assign(new Error('x'), { $metadata: { httpStatusCode: 409 } })],
  ])('maps %s to KeyExists', async (_label, error) => {
    s3.on(PutObjectCommand).rejects(error);
    await expect(makeBlob().putImmutable('k', new Uint8Array(), 'a/b')).rejects.toBeInstanceOf(
      KeyExists,
    );
  });

  it('maps If-Match on an absent key (404) to KeyExists, like the memory adapter; not for If-None-Match', async () => {
    s3.on(PutObjectCommand).rejects(httpError('NoSuchKey', 404));
    await expect(
      makeBlob().putImmutable('k', new Uint8Array(), 'a/b', { ifMatch: '"e"' }),
    ).rejects.toBeInstanceOf(KeyExists);
    await expect(makeBlob().putImmutable('k', new Uint8Array(), 'a/b')).rejects.not.toBeInstanceOf(
      KeyExists,
    );
  });

  it('lets other errors through', async () => {
    s3.on(PutObjectCommand).rejects(httpError('AccessDenied', 403));
    await expect(makeBlob().putImmutable('k', new Uint8Array(), 'a/b')).rejects.toThrow(
      'AccessDenied',
    );
  });

  it('rejects an empty key or one over 1,024 bytes before sending', async () => {
    await expect(makeBlob().putImmutable('', new Uint8Array(), 'a/b')).rejects.toThrow(RangeError);
    await expect(
      makeBlob().putImmutable('k'.repeat(1025), new Uint8Array(), 'a/b'),
    ).rejects.toThrow(RangeError);
    expect(s3.commandCalls(PutObjectCommand)).toHaveLength(0);
  });
});

describe('AwsBlob reads', () => {
  it('get returns bytes, etag and lastModified; a missing key is null', async () => {
    const lastModified = new Date('2026-01-01T00:00:00Z');
    s3.on(GetObjectCommand).resolves({
      Body: { transformToByteArray: () => Promise.resolve(new Uint8Array([9])) } as never,
      ETag: '"e"',
      LastModified: lastModified,
    });
    expect(await makeBlob().get('k')).toEqual({
      bytes: new Uint8Array([9]),
      etag: '"e"',
      lastModified,
    });
    s3.on(GetObjectCommand).rejects(httpError('NoSuchKey', 404));
    expect(await makeBlob().get('k')).toBeNull();
  });

  it('head returns size, and a missing key is null', async () => {
    const lastModified = new Date('2026-01-01T00:00:00Z');
    s3.on(HeadObjectCommand).resolves({
      ETag: '"e"',
      ContentLength: 12,
      LastModified: lastModified,
    });
    expect(await makeBlob().head('k')).toEqual({ etag: '"e"', bytes: 12, lastModified });
    s3.on(HeadObjectCommand).rejects(httpError('NotFound', 404));
    expect(await makeBlob().head('k')).toBeNull();
  });

  it('get and head pass other errors through', async () => {
    s3.on(GetObjectCommand).rejects(httpError('AccessDenied', 403));
    s3.on(HeadObjectCommand).rejects(httpError('AccessDenied', 403));
    await expect(makeBlob().get('k')).rejects.toThrow('AccessDenied');
    await expect(makeBlob().head('k')).rejects.toThrow('AccessDenied');
  });

  it('list uses Prefix and StartAfter and returns next only when truncated', async () => {
    const t = new Date('2026-01-01T00:00:00Z');
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [
          { Key: 'p/a', LastModified: t },
          { Key: 'p/b', LastModified: t },
        ],
        IsTruncated: true,
      })
      .resolvesOnce({ Contents: [{ Key: 'p/c', LastModified: t }], IsTruncated: false });
    const first = await makeBlob().list('p/', 'p/');
    expect(first).toEqual({
      objects: [
        { key: 'p/a', lastModified: t },
        { key: 'p/b', lastModified: t },
      ],
      next: 'p/b',
    });
    const second = await makeBlob().list('p/', first.next);
    expect(second.next).toBeUndefined();
    const calls = s3.commandCalls(ListObjectsV2Command).map((c) => c.args[0].input);
    expect(calls[0]).toMatchObject({ Bucket: 'artifacts-test', Prefix: 'p/', StartAfter: 'p/' });
    expect(calls[1]?.StartAfter).toBe('p/b');
  });

  it('list of an empty prefix returns no objects', async () => {
    s3.on(ListObjectsV2Command).resolves({});
    expect(await makeBlob().list('nothing/')).toEqual({ objects: [] });
  });
});

describe('AwsBlob deletes (29.13)', () => {
  it('delete sends Bucket and Key only, never a VersionId', async () => {
    s3.on(DeleteObjectCommand).resolves({});
    await makeBlob().delete('k');
    expect(s3.commandCalls(DeleteObjectCommand)[0]?.args[0].input).toEqual({
      Bucket: 'artifacts-test',
      Key: 'k',
    });
  });

  it('deleteCurrent sends DeleteObjects with keys only, and splits deleted from failed', async () => {
    s3.on(DeleteObjectsCommand).resolves({
      Deleted: [{ Key: 'a' }, { Key: 'c' }],
      Errors: [{ Key: 'b', Code: 'AccessDenied' }],
    });
    const out = await makeBlob().deleteCurrent(['a', 'b', 'c']);
    expect(out).toEqual({ deleted: ['a', 'c'], failed: ['b'] });
    const input = s3.commandCalls(DeleteObjectsCommand)[0]?.args[0].input;
    expect(input?.Delete?.Objects).toEqual([{ Key: 'a' }, { Key: 'b' }, { Key: 'c' }]);
    for (const object of input?.Delete?.Objects ?? []) {
      expect(Object.keys(object)).toEqual(['Key']);
      expect(object).not.toHaveProperty('VersionId');
    }
  });

  it('counts a key that S3 reports neither way as failed, not deleted', async () => {
    s3.on(DeleteObjectsCommand).resolves({ Deleted: [{ Key: 'a' }] });
    expect(await makeBlob().deleteCurrent(['a', 'b'])).toEqual({ deleted: ['a'], failed: ['b'] });
  });

  it('rejects 0 or more than 1,000 keys', async () => {
    await expect(makeBlob().deleteCurrent([])).rejects.toThrow(RangeError);
    await expect(
      makeBlob().deleteCurrent(Array.from({ length: 1001 }, (_, i) => `k${String(i)}`)),
    ).rejects.toThrow(RangeError);
    expect(s3.commandCalls(DeleteObjectsCommand)).toHaveLength(0);
  });
});

describe('AwsBlob.presignGet', () => {
  it('signs a GET for the key that expires in 900 seconds', async () => {
    const url = new URL(await makeBlob().presignGet('projects/p/result.json', 900));
    expect(url.hostname).toContain('artifacts-test');
    expect(decodeURIComponent(url.pathname)).toBe('/projects/p/result.json');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-Signature')).not.toBeNull();
    // Presigning is local: no request was sent.
    expect(s3.calls()).toHaveLength(0);
  });
});
