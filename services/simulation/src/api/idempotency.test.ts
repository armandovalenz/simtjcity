import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../adapters/memory/db.js';
import { buildIdempotencyRecord } from '../store/items.js';
import { bodyHash, lookupIdempotency } from './idempotency.js';

const SUB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEY = 'idem-0123456789abcdef';
const CREATED = '2026-01-01T00:00:00.000Z';

describe('bodyHash', () => {
  it('ignores key order and whitespace, and tells different bodies apart (1.7)', () => {
    const a = JSON.parse('{"a":1,"b":{"c":2,"d":[1,2]}}') as unknown;
    const b = JSON.parse('{ "b": {"d":[1,2], "c":2}, "a": 1 }') as unknown;
    expect(bodyHash(a)).toBe(bodyHash(b));
    expect(bodyHash(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(bodyHash({ a: 2 })).not.toBe(bodyHash({ a: 1 }));
  });
});

describe('lookupIdempotency', () => {
  const record = (hash: string) =>
    buildIdempotencyRecord({
      sub: SUB,
      idempotencyKey: KEY,
      bodyHash: hash,
      runId: 'run-1',
      projectId: 'prj-1',
      createdAt: CREATED,
    });
  const args = (hash: string, nowIso: string) => ({
    sub: SUB,
    idempotencyKey: KEY,
    bodyHash: hash,
    nowIso,
  });

  it('is NONE without a record', async () => {
    expect(await lookupIdempotency(new MemoryDb(), args('h', CREATED))).toEqual({ kind: 'NONE' });
  });

  it('is REPLAY for an equal hash and CONFLICT for a different one', async () => {
    const db = new MemoryDb();
    await db.putItem(record('sha256:x'));
    expect(await lookupIdempotency(db, args('sha256:x', CREATED))).toEqual({
      kind: 'REPLAY',
      runId: 'run-1',
    });
    expect(await lookupIdempotency(db, args('sha256:y', CREATED))).toEqual({ kind: 'CONFLICT' });
  });

  it('counts an expired record as absent (24 hours)', async () => {
    const db = new MemoryDb();
    await db.putItem(record('sha256:x'));
    expect(await lookupIdempotency(db, args('sha256:x', '2026-01-01T23:59:59.000Z'))).toMatchObject(
      { kind: 'REPLAY' },
    );
    expect(await lookupIdempotency(db, args('sha256:y', '2026-01-02T00:00:01.000Z'))).toEqual({
      kind: 'NONE',
    });
  });
});
