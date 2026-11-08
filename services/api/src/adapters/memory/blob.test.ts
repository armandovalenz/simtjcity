import { beforeEach, describe, expect, it } from 'vitest';
import { KeyExists } from '../../ports/blob.js';
import { MemoryBlob } from './blob.js';
import { TestClock } from './clock.js';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);

let clock: TestClock;
let blob: MemoryBlob;

beforeEach(() => {
  clock = new TestClock();
  blob = new MemoryBlob({ clock, listPageSize: 2 });
});

describe('MemoryBlob putImmutable', () => {
  it('stores an object and reads it back with etag and lastModified', async () => {
    const { etag } = await blob.putImmutable('a/b.json', bytes('{}'), 'application/json');
    const got = await blob.get('a/b.json');
    expect(text(got?.bytes ?? new Uint8Array())).toBe('{}');
    expect(got?.etag).toBe(etag);
    expect(got?.lastModified).toEqual(clock.now());
    expect(await blob.head('a/b.json')).toEqual({ etag, bytes: 2, lastModified: clock.now() });
    expect(await blob.get('missing')).toBeNull();
  });

  it('If-None-Match: * throws KeyExists and leaves the first object (Requirement 5.5)', async () => {
    await blob.putImmutable('k', bytes('one'), 'text/plain');
    await expect(blob.putImmutable('k', bytes('two'), 'text/plain')).rejects.toBeInstanceOf(
      KeyExists,
    );
    expect(text((await blob.get('k'))?.bytes ?? new Uint8Array())).toBe('one');
  });

  it('If-Match replaces only when the etag matches, keeping the old version noncurrent', async () => {
    const { etag } = await blob.putImmutable('k', bytes('one'), 'text/plain');
    await expect(
      blob.putImmutable('k', bytes('two'), 'text/plain', { ifMatch: '"nope"' }),
    ).rejects.toBeInstanceOf(KeyExists);
    await blob.putImmutable('k', bytes('two'), 'text/plain', { ifMatch: etag });
    expect(text((await blob.get('k'))?.bytes ?? new Uint8Array())).toBe('two');
    expect(blob.noncurrentVersionCount()).toBe(1);
  });

  it('If-Match on an absent key fails', async () => {
    await expect(
      blob.putImmutable('k', bytes('x'), 'text/plain', { ifMatch: '"e"' }),
    ).rejects.toBeInstanceOf(KeyExists);
  });

  it('copies bytes on write and on read', async () => {
    const input = bytes('abc');
    await blob.putImmutable('k', input, 'text/plain');
    input[0] = 0;
    const first = await blob.get('k');
    if (first) first.bytes[1] = 0;
    expect(text((await blob.get('k'))?.bytes ?? new Uint8Array())).toBe('abc');
  });

  it('rejects an empty key', async () => {
    await expect(blob.putImmutable('', bytes('x'), 'text/plain')).rejects.toThrow(/InvalidKey/);
  });
});

describe('MemoryBlob delete', () => {
  it('delete adds a delete marker and keeps the earlier version (Requirement 29.13)', async () => {
    await blob.putImmutable('k', bytes('one'), 'text/plain');
    await blob.delete('k');
    expect(await blob.get('k')).toBeNull();
    const versions = blob.versionsOf('k');
    expect(versions.map((v) => v.deleteMarker)).toEqual([true, false]);
    expect(blob.noncurrentVersionCount()).toBe(1);
    // The key is free again for If-None-Match.
    await blob.putImmutable('k', bytes('again'), 'text/plain');
  });

  it('deleteCurrent deletes current versions only and reports failures', async () => {
    await blob.putImmutable('a', bytes('1'), 'text/plain');
    await blob.putImmutable('b', bytes('2'), 'text/plain');
    blob.failDeletesFor(['b']);
    expect(await blob.deleteCurrent(['a', 'b'])).toEqual({ deleted: ['a'], failed: ['b'] });
    expect(blob.currentKeys()).toEqual(['b']);
    expect(blob.noncurrentVersionCount()).toBe(1);
  });

  it('deleteCurrent rejects 0 and 1,001 keys', async () => {
    await expect(blob.deleteCurrent([])).rejects.toThrow(/1 to 1,000/);
    await expect(
      blob.deleteCurrent(Array.from({ length: 1001 }, (_, i) => `k${String(i)}`)),
    ).rejects.toThrow(/1 to 1,000/);
  });
});

describe('MemoryBlob list', () => {
  it('lists current objects under a prefix in key order, paged', async () => {
    for (const k of ['p/3', 'p/1', 'q/1', 'p/2'])
      await blob.putImmutable(k, bytes(k), 'text/plain');
    await blob.delete('p/2');
    const first = await blob.list('p/');
    expect(first.objects.map((o) => o.key)).toEqual(['p/1', 'p/3']);
    expect(first.next).toBeUndefined();

    await blob.putImmutable('p/4', bytes('4'), 'text/plain');
    const page1 = await blob.list('p/');
    expect(page1.objects.map((o) => o.key)).toEqual(['p/1', 'p/3']);
    expect(page1.next).toBe('p/3');
    const page2 = await blob.list('p/', page1.next);
    expect(page2.objects.map((o) => o.key)).toEqual(['p/4']);
  });

  it('reports lastModified from the injected clock', async () => {
    await blob.putImmutable('p/1', bytes('1'), 'text/plain');
    clock.advanceSeconds(121);
    await blob.putImmutable('p/2', bytes('2'), 'text/plain');
    const { objects } = await blob.list('p/');
    expect(
      (objects[1]?.lastModified.getTime() ?? 0) - (objects[0]?.lastModified.getTime() ?? 0),
    ).toBe(121_000);
  });
});

describe('MemoryBlob presignGet', () => {
  it('returns a fake URL for a 900 second expiry', async () => {
    const url = await blob.presignGet('a b/c.json', 900);
    expect(url).toContain('memory-bucket.invalid');
    expect(url).toContain(encodeURIComponent('a b/c.json'));
    expect(url).toContain(String(Math.floor(clock.now().getTime() / 1000) + 900));
  });
});
