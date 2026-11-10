import { describe, expect, it } from 'vitest';
import { StoreUnavailableError } from '../app/ports.js';
import { InMemoryBlob } from './in-memory-blob.js';
import { InMemoryMeta } from './in-memory-meta.js';

const PRJ = 'prj-01aaaaaaaaaaaaaaaaaaaaaaaa';
const project = { PK: `PROJECT#${PRJ}`, SK: 'META' };
const pointer = (n: string): Record<string, unknown> => ({
  PK: `COMPARISON#cmp-${n}`,
  SK: 'META',
  GSI1PK: `PROJECT#${PRJ}#COMPARISONS`,
  GSI1SK: `2026-01-01T00:00:00.00${n}Z#x`,
});

describe('InMemoryMeta (labeled fake)', () => {
  it('conditional put twice gives written then exists', async () => {
    const meta = new InMemoryMeta();
    meta.seed('projects', project);
    expect(await meta.putPointerIfProjectActive(pointer('1'), PRJ)).toBe('written');
    expect(await meta.putPointerIfProjectActive(pointer('1'), PRJ)).toBe('exists');
  });
  it('a deleting project gives projectGone and writes nothing', async () => {
    const meta = new InMemoryMeta();
    meta.seed('projects', project);
    meta.setDeleting(PRJ);
    const before = meta.snapshot();
    expect(await meta.putPointerIfProjectActive(pointer('1'), PRJ)).toBe('projectGone');
    expect(meta.snapshot()).toBe(before);
  });
  it('reports existsAndProjectGone when both conditions fail', async () => {
    const meta = new InMemoryMeta();
    meta.seed('projects', project);
    await meta.putPointerIfProjectActive(pointer('1'), PRJ);
    meta.setDeleting(PRJ);
    expect(await meta.putPointerIfProjectActive(pointer('1'), PRJ)).toBe('existsAndProjectGone');
  });
  it('queries GSI1 newest first with Limit and LastEvaluatedKey', async () => {
    const meta = new InMemoryMeta();
    meta.seed('projects', project);
    for (const n of ['1', '2', '3']) await meta.putPointerIfProjectActive(pointer(n), PRJ);
    const q = { pk: `PROJECT#${PRJ}#COMPARISONS`, forward: false as const, limit: 2 };
    const first = await meta.queryGsi1('projects', q);
    expect(first.items.map((i) => i['PK'])).toEqual(['COMPARISON#cmp-3', 'COMPARISON#cmp-2']);
    expect(first.lastKey).toBeDefined();
    const second = await meta.queryGsi1('projects', {
      ...q,
      ...(first.lastKey ? { startKey: first.lastKey } : {}),
    });
    expect(second.items.map((i) => i['PK'])).toEqual(['COMPARISON#cmp-1']);
    expect(second.lastKey).toBeUndefined();
  });
  it('an injected fault throws StoreUnavailableError', async () => {
    const meta = new InMemoryMeta();
    meta.failNext('get');
    await expect(meta.get('projects', project)).rejects.toBeInstanceOf(StoreUnavailableError);
    await expect(meta.get('projects', project)).resolves.toBeNull();
  });
});

describe('InMemoryBlob (labeled fake)', () => {
  const bytes = new TextEncoder().encode('{}');
  it('put twice gives written then exists, and keeps the first body', async () => {
    const blob = new InMemoryBlob();
    expect(await blob.putIfAbsent('k', bytes)).toBe('written');
    expect(await blob.putIfAbsent('k', new Uint8Array([1]))).toBe('exists');
    expect(await blob.get('k')).toEqual(bytes);
  });
  it.each([412, 409] as const)('an injected %i gives exists', async (status) => {
    const blob = new InMemoryBlob();
    blob.injectConflict(status);
    expect(await blob.putIfAbsent('k', bytes)).toBe('exists');
    expect(blob.has('k')).toBe(false);
  });
  it('get returns null for a missing key and logs the key', async () => {
    const blob = new InMemoryBlob();
    expect(await blob.get('nope')).toBeNull();
    expect(blob.getLog).toEqual(['nope']);
  });
  it('an injected fault throws StoreUnavailableError', async () => {
    const blob = new InMemoryBlob();
    blob.failNext('get');
    await expect(blob.get('k')).rejects.toBeInstanceOf(StoreUnavailableError);
  });
});
