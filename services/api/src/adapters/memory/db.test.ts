import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { ConditionFailed, TransactionCanceled } from '../../ports/db.js';
import type { Item, Key } from '../../ports/types.js';
import { TestClock } from './clock.js';
import { MemoryDb } from './db.js';

let clock: TestClock;
let db: MemoryDb;

beforeEach(() => {
  clock = new TestClock();
  db = new MemoryDb({ clock });
});

const project = (id: string, extra: Item = {}): Item => ({
  PK: `PROJECT#${id}`,
  SK: 'META',
  name: id,
  ...extra,
});

describe('MemoryDb get/put/delete', () => {
  it('stores and returns a copy of an item', async () => {
    const item = project('prj-a', { nested: { n: 1 } });
    await db.put(item);
    const read = await db.get({ PK: 'PROJECT#prj-a', SK: 'META' });
    expect(read).toEqual(item);
    expect(read).not.toBe(item);
    expect(await db.get({ PK: 'PROJECT#prj-b', SK: 'META' })).toBeNull();
  });

  it('attribute_not_exists rejects a second put with ConditionFailed', async () => {
    const cond = { kind: 'attributeNotExists', attribute: 'PK' } as const;
    await db.put(project('prj-a'), cond);
    await expect(db.put(project('prj-a', { name: 'other' }), cond)).rejects.toBeInstanceOf(
      ConditionFailed,
    );
    expect((await db.get({ PK: 'PROJECT#prj-a', SK: 'META' }))?.['name']).toBe('prj-a');
  });

  it('attribute_exists, equals and IN evaluate against the stored item', async () => {
    await db.put(project('prj-a', { status: 'PENDING' }));
    const key: Key = { PK: 'PROJECT#prj-a', SK: 'META' };
    await db.update(key, { set: { n: 1 } }, { kind: 'attributeExists', attribute: 'status' });
    await db.update(
      key,
      { set: { n: 2 } },
      { kind: 'equals', attribute: 'status', value: 'PENDING' },
    );
    await db.update(
      key,
      { set: { n: 3 } },
      { kind: 'in', attribute: 'status', values: ['PENDING', 'PREPARING'] },
    );
    await expect(
      db.update(
        key,
        { set: { n: 4 } },
        { kind: 'in', attribute: 'status', values: ['READY', 'FAILED'] },
      ),
    ).rejects.toBeInstanceOf(ConditionFailed);
    await expect(
      db.update(key, { set: { n: 5 } }, { kind: 'equals', attribute: 'missing', value: 'x' }),
    ).rejects.toBeInstanceOf(ConditionFailed);
    expect((await db.get(key))?.['n']).toBe(3);
  });

  it('and combines conditions', async () => {
    await db.put(project('prj-a', { status: 'PENDING' }));
    const key: Key = { PK: 'PROJECT#prj-a', SK: 'META' };
    const both = {
      kind: 'and',
      conditions: [
        { kind: 'attributeExists', attribute: 'status' },
        { kind: 'equals', attribute: 'status', value: 'READY' },
      ],
    } as const;
    await expect(db.update(key, { set: { n: 1 } }, both)).rejects.toBeInstanceOf(ConditionFailed);
  });

  it('rejects an item without string PK and SK, and an oversized item', async () => {
    await expect(db.put({ PK: 'x' })).rejects.toThrow(/PK and SK/);
    await expect(db.put(project('prj-a', { blob: 'x'.repeat(401 * 1024) }))).rejects.toThrow(
      /size/,
    );
  });

  it('delete is unconditional and idempotent', async () => {
    await db.put(project('prj-a'));
    await db.delete({ PK: 'PROJECT#prj-a', SK: 'META' });
    await db.delete({ PK: 'PROJECT#prj-a', SK: 'META' });
    expect(await db.get({ PK: 'PROJECT#prj-a', SK: 'META' })).toBeNull();
  });

  it('keeps the two tables separate', async () => {
    await db.put(project('prj-a'));
    expect(await db.get({ PK: 'PROJECT#prj-a', SK: 'META' }, { table: 'simulations' })).toBeNull();
  });
});

describe('MemoryDb update', () => {
  it('sets and removes attributes and returns the new item', async () => {
    await db.put(project('prj-a', { a: 1, b: 2 }));
    const next = await db.update(
      { PK: 'PROJECT#prj-a', SK: 'META' },
      { set: { a: 9 }, remove: ['b'] },
    );
    expect(next).toEqual(project('prj-a', { a: 9 }));
  });

  it('refuses to change a key attribute', async () => {
    await db.put(project('prj-a'));
    await expect(
      db.update({ PK: 'PROJECT#prj-a', SK: 'META' }, { set: { SK: 'X' } }),
    ).rejects.toThrow(/key attribute/);
  });
});

describe('MemoryDb transact', () => {
  it('commits every operation together', async () => {
    await db.put(project('prj-a', { head: 'v000001' }));
    await db.transact([
      {
        kind: 'put',
        item: { PK: 'SCENARIO#s', SK: 'VERSION#v000002' },
        cond: { kind: 'attributeNotExists', attribute: 'PK' },
      },
      {
        kind: 'update',
        key: { PK: 'PROJECT#prj-a', SK: 'META' },
        update: { set: { head: 'v000002' } },
        cond: { kind: 'equals', attribute: 'head', value: 'v000001' },
      },
    ]);
    expect((await db.get({ PK: 'PROJECT#prj-a', SK: 'META' }))?.['head']).toBe('v000002');
    expect(await db.get({ PK: 'SCENARIO#s', SK: 'VERSION#v000002' })).not.toBeNull();
  });

  it('cancels with a reason per item and applies nothing', async () => {
    await db.put(project('prj-a', { head: 'v000005' }));
    const err: unknown = await db
      .transact([
        { kind: 'put', item: { PK: 'SCENARIO#s', SK: 'VERSION#v000002' } },
        {
          kind: 'update',
          key: { PK: 'PROJECT#prj-a', SK: 'META' },
          update: { set: { head: 'v000002' } },
          cond: { kind: 'equals', attribute: 'head', value: 'v000001' },
        },
      ])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TransactionCanceled);
    expect((err as TransactionCanceled).reasons).toEqual(['None', 'ConditionalCheckFailed']);
    expect(await db.get({ PK: 'SCENARIO#s', SK: 'VERSION#v000002' })).toBeNull();
    expect((await db.get({ PK: 'PROJECT#prj-a', SK: 'META' }))?.['head']).toBe('v000005');
  });

  it('check ops guard without writing, and delete ops remove', async () => {
    await db.put(project('prj-a'));
    await db.put(project('prj-b'));
    await db.transact([
      {
        kind: 'check',
        key: { PK: 'PROJECT#prj-a', SK: 'META' },
        cond: { kind: 'attributeExists', attribute: 'PK' },
      },
      { kind: 'delete', key: { PK: 'PROJECT#prj-b', SK: 'META' } },
    ]);
    expect(await db.get({ PK: 'PROJECT#prj-b', SK: 'META' })).toBeNull();
    await expect(
      db.transact([
        {
          kind: 'check',
          key: { PK: 'PROJECT#prj-zzz', SK: 'META' },
          cond: { kind: 'attributeExists', attribute: 'PK' },
        },
      ]),
    ).rejects.toBeInstanceOf(TransactionCanceled);
  });

  it('rejects two operations on one item and more than 100 operations', async () => {
    const op = { kind: 'put', item: project('prj-a') } as const;
    await expect(db.transact([op, op])).rejects.toThrow(/more than once/);
    const many = Array.from(
      { length: 101 },
      (_, i) => ({ kind: 'put', item: project(`prj-${String(i)}`) }) as const,
    );
    await expect(db.transact(many)).rejects.toThrow(/1 to 100/);
  });
});

describe('MemoryDb TTL', () => {
  it('counts an expired item as absent for get, query and conditions', async () => {
    const expiresAt = Math.floor(clock.now().getTime() / 1000) + 60;
    await db.put({ PK: 'IDEMP#u', SK: 'KEY#k', expiresAt });
    expect(await db.get({ PK: 'IDEMP#u', SK: 'KEY#k' })).not.toBeNull();
    clock.advanceSeconds(61);
    expect(await db.get({ PK: 'IDEMP#u', SK: 'KEY#k' })).toBeNull();
    expect((await db.query({ pk: 'IDEMP#u', forward: true, limit: 10 })).items).toEqual([]);
    // attribute_not_exists(PK) holds again, so the key can be reused.
    await db.put({ PK: 'IDEMP#u', SK: 'KEY#k' }, { kind: 'attributeNotExists', attribute: 'PK' });
  });

  it('keeps an item whose expiresAt is exactly now', async () => {
    const expiresAt = Math.floor(clock.now().getTime() / 1000) + 10;
    await db.put({ PK: 'IDEMP#u', SK: 'KEY#k', expiresAt });
    clock.advanceSeconds(10);
    expect(await db.get({ PK: 'IDEMP#u', SK: 'KEY#k' })).not.toBeNull();
  });
});

describe('MemoryDb batchGet', () => {
  it('returns items in key order with null for missing', async () => {
    await db.put(project('prj-a'));
    const result = await db.batchGet([
      { PK: 'PROJECT#prj-x', SK: 'META' },
      { PK: 'PROJECT#prj-a', SK: 'META' },
    ]);
    expect(result).toEqual([null, project('prj-a')]);
  });
});

describe('MemoryDb query', () => {
  it('queries a base partition with begins_with, both directions', async () => {
    for (const sk of ['AREA#a2', 'AREA#a1', 'SCENARIO#s1', 'MEMBER#u']) {
      await db.put({ PK: 'PROJECT#p', SK: sk });
    }
    const fwd = await db.query({
      pk: 'PROJECT#p',
      skBeginsWith: 'AREA#',
      forward: true,
      limit: 10,
    });
    expect(fwd.items.map((i) => i['SK'])).toEqual(['AREA#a1', 'AREA#a2']);
    const rev = await db.query({
      pk: 'PROJECT#p',
      skBeginsWith: 'AREA#',
      forward: false,
      limit: 10,
    });
    expect(rev.items.map((i) => i['SK'])).toEqual(['AREA#a2', 'AREA#a1']);
  });

  it('lists projects on GSI1 in createdAt order', async () => {
    await db.put(project('prj-b', { GSI1PK: 'PROJECTS', GSI1SK: 'PROJECT#2026-01-02#prj-b' }));
    await db.put(project('prj-a', { GSI1PK: 'PROJECTS', GSI1SK: 'PROJECT#2026-01-01#prj-a' }));
    await db.put(project('prj-c')); // sparse: no GSI1 attributes
    const { items } = await db.query({ index: 'GSI1', pk: 'PROJECTS', forward: true, limit: 10 });
    expect(items.map((i) => i['name'])).toEqual(['prj-a', 'prj-b']);
  });

  it('lists the projects of a user on MemberIndex with only projected attributes', async () => {
    await db.put({
      PK: 'PROJECT#p1',
      SK: 'MEMBER#u',
      MemberPK: 'MEMBER#u',
      MemberSK: 'PROJECT#p1',
      addedAt: '2026-01-01T00:00:00.000Z',
      role: 'Planner',
    });
    const { items } = await db.query({
      index: 'MemberIndex',
      pk: 'MEMBER#u',
      forward: true,
      limit: 10,
    });
    expect(items).toEqual([
      {
        PK: 'PROJECT#p1',
        SK: 'MEMBER#u',
        MemberPK: 'MEMBER#u',
        MemberSK: 'PROJECT#p1',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('projects ProjectItemsIndex as keys only on projects and keys plus status on simulations', async () => {
    const pk = 'PROJECTITEMS#prj-a';
    await db.put({ PK: 'PROJECT#prj-a', SK: 'META', ProjectItemsPK: pk, name: 'n' });
    await db.transact([
      {
        kind: 'put',
        table: 'simulations',
        item: { PK: 'RUN#r', SK: 'META', ProjectItemsPK: pk, status: 'RUNNING', other: 1 },
      },
    ]);
    const projects = await db.query({ index: 'ProjectItemsIndex', pk, forward: true, limit: 10 });
    expect(projects.items).toEqual([{ PK: 'PROJECT#prj-a', SK: 'META', ProjectItemsPK: pk }]);
    const sims = await db.query({
      table: 'simulations',
      index: 'ProjectItemsIndex',
      pk,
      forward: true,
      limit: 10,
    });
    expect(sims.items).toEqual([
      { PK: 'RUN#r', SK: 'META', ProjectItemsPK: pk, status: 'RUNNING' },
    ]);
  });

  it('pages with limit and lastKey', async () => {
    for (let i = 0; i < 5; i++) await db.put({ PK: 'PROJECT#p', SK: `AREA#a${String(i)}` });
    const first = await db.query({ pk: 'PROJECT#p', forward: true, limit: 2 });
    expect(first.items.map((i) => i['SK'])).toEqual(['AREA#a0', 'AREA#a1']);
    expect(first.lastKey).toEqual({ PK: 'PROJECT#p', SK: 'AREA#a1' });
    const last = await db.query({
      pk: 'PROJECT#p',
      forward: true,
      limit: 10,
      startKey: { PK: 'PROJECT#p', SK: 'AREA#a3' },
    });
    expect(last.items.map((i) => i['SK'])).toEqual(['AREA#a4']);
    expect(last.lastKey).toBeUndefined();
  });

  it('refuses a consistent read on an index and an index of the wrong table', async () => {
    await expect(
      db.query({ index: 'GSI1', pk: 'PROJECTS', forward: true, limit: 1, consistent: true }),
    ).rejects.toThrow(/consistent/);
    await expect(
      db.query({ index: 'MemberIndex', table: 'simulations', pk: 'x', forward: true, limit: 1 }),
    ).rejects.toThrow(/index/);
  });

  it('rejects an invalid limit', async () => {
    await expect(db.query({ pk: 'x', forward: true, limit: 0 })).rejects.toThrow(/limit/);
  });

  it('property: paging at any limit visits every item once, in order, forward and reverse', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z0-9]{1,6}$/), { minLength: 0, maxLength: 20 }),
        fc.integer({ min: 1, max: 7 }),
        fc.boolean(),
        async (sks, limit, forward) => {
          const local = new MemoryDb({ clock: new TestClock() });
          for (const sk of sks) await local.put({ PK: 'P', SK: `S#${sk}` });
          const seen: string[] = [];
          let startKey: Key | undefined;
          do {
            const page: Awaited<ReturnType<MemoryDb['query']>> = await local.query({
              pk: 'P',
              forward,
              limit,
              ...(startKey === undefined ? {} : { startKey }),
            });
            seen.push(...page.items.map((i) => String(i['SK'])));
            startKey = page.lastKey;
          } while (startKey !== undefined);
          const expected = sks.map((s) => `S#${s}`).sort();
          expect(seen).toEqual(forward ? expected : expected.reverse());
        },
      ),
    );
  });
});

describe('MemoryDb ProjectItemsIndex lag', () => {
  const pk = 'PROJECTITEMS#prj-a';

  it('shows writes and deletes only after the injected lag', async () => {
    db.setProjectItemsIndexLagMs(5000);
    await db.put({ PK: 'PROJECT#prj-a', SK: 'META', ProjectItemsPK: pk });
    const q = () => db.query({ index: 'ProjectItemsIndex', pk, forward: true, limit: 10 });
    expect((await q()).items).toEqual([]);
    // The base table is strongly consistent regardless.
    expect(await db.get({ PK: 'PROJECT#prj-a', SK: 'META' })).not.toBeNull();
    clock.advanceMs(4999);
    expect((await q()).items).toEqual([]);
    clock.advanceMs(1);
    expect((await q()).items).toHaveLength(1);

    await db.delete({ PK: 'PROJECT#prj-a', SK: 'META' });
    expect((await q()).items).toHaveLength(1); // delete not yet visible
    clock.advanceMs(5000);
    expect((await q()).items).toEqual([]);
  });

  it('has no lag by default', async () => {
    await db.put({ PK: 'PROJECT#prj-a', SK: 'META', ProjectItemsPK: pk });
    expect(
      (await db.query({ index: 'ProjectItemsIndex', pk, forward: true, limit: 10 })).items,
    ).toHaveLength(1);
  });
});

describe('MemoryDb concurrency and scan', () => {
  it('property: concurrent attribute_not_exists puts create exactly one item (Requirement 12.6)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 12 }), async (writers) => {
        const local = new MemoryDb({ clock: new TestClock() });
        const results = await Promise.allSettled(
          Array.from({ length: writers }, (_, i) =>
            local.put(
              { PK: 'IDEMP#u', SK: 'KEY#k', writer: i },
              { kind: 'attributeNotExists', attribute: 'PK' },
            ),
          ),
        );
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(local.items()).toHaveLength(1);
      }),
    );
  });

  it('exposes no scan method (Requirement 17.2)', () => {
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(db) as object);
    expect(methods.filter((m) => /scan/i.test(m))).toEqual([]);
  });
});
