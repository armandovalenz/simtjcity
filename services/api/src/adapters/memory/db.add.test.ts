// `UpdateSpec.add` (`ADD attribute :n`), added for the daily AI counter (Requirement 17.59).
import { describe, expect, it } from 'vitest';
import { ExpressionBuilder, compileUpdate } from '../aws/expression.js';
import { TestClock } from './clock.js';
import { MemoryDb } from './db.js';

const key = { PK: 'AIRATE#sub', SK: 'DAY#2026-01-01' };

describe('UpdateSpec.add', () => {
  it('creates a missing number attribute at the amount and then adds to it', async () => {
    const db = new MemoryDb({ clock: new TestClock() });
    expect((await db.update(key, { add: { requestCount: 1 } }))['requestCount']).toBe(1);
    expect(await db.update(key, { add: { requestCount: 1 }, set: { expiresAt: 5 } })).toMatchObject(
      { requestCount: 2, expiresAt: 5 },
    );
  });

  it('is rejected on a non-number attribute and on a path that is also set', async () => {
    const db = new MemoryDb({ clock: new TestClock() });
    await db.put({ ...key, requestCount: 'x' });
    await expect(db.update(key, { add: { requestCount: 1 } })).rejects.toThrow(
      /ADD needs a number/,
    );
    await expect(
      db.update(key, { add: { requestCount: 1 }, set: { requestCount: 1 } }),
    ).rejects.toThrow(/overlapping/);
  });

  it('compiles to an ADD clause next to SET and REMOVE', () => {
    const b = new ExpressionBuilder();
    expect(compileUpdate({ a: 1 }, ['c'], b, { n: 2 })).toBe(
      'SET #n0 = :v0 REMOVE #n1 ADD #n2 :v1',
    );
    expect(b.attributes().ExpressionAttributeNames).toEqual({ '#n0': 'a', '#n1': 'c', '#n2': 'n' });
    expect(compileUpdate(undefined, undefined, new ExpressionBuilder(), { n: 1 })).toBe(
      'ADD #n0 :v0',
    );
  });
});
