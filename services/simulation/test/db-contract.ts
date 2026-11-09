// Behavior every Db adapter must share. Run against the memory adapter (unit) and the
// DynamoDB adapter (DynamoDB Local), so the two cannot drift.
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/ports/db.js';

let counter = 0;
const unique = (): string => `${String(Date.now())}-${String(counter++)}`;

export function describeDbContract(name: string, makeDb: () => Promise<Db> | Db): void {
  describe(`Db contract: ${name}`, () => {
    const run = (id: string) => ({ PK: `RUN#${id}`, SK: 'META' });

    it('puts and gets an item; a conditional put on an existing key reports false', async () => {
      const db = await makeDb();
      const id = unique();
      expect(await db.putItem({ ...run(id), status: 'CREATED' }, { ifNotExists: true })).toBe(true);
      expect(await db.putItem({ ...run(id), status: 'X' }, { ifNotExists: true })).toBe(false);
      expect(await db.getItem(run(id), { consistent: true })).toEqual({
        ...run(id),
        status: 'CREATED',
      });
      expect(await db.getItem(run(`missing-${id}`))).toBeUndefined();
    });

    it('updates under a condition and returns the old image when it fails', async () => {
      const db = await makeDb();
      const id = unique();
      await db.putItem({ ...run(id), status: 'CREATED', n: 1 });
      expect(
        await db.updateItem({
          key: run(id),
          set: { status: 'VALIDATING' },
          add: { n: 2 },
          ifEquals: { status: 'CREATED' },
        }),
      ).toEqual({ ok: true });
      const failed = await db.updateItem({
        key: run(id),
        set: { status: 'QUEUED' },
        ifEquals: { status: 'CREATED' },
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.reason).toBe('CONDITION_FAILED');
        expect(failed.old).toMatchObject({ status: 'VALIDATING', n: 3 });
      }
      expect(await db.getItem(run(id))).toMatchObject({ status: 'VALIDATING', n: 3 });
    });

    it('does not create an item when an equality condition meets a missing item', async () => {
      const db = await makeDb();
      const id = unique();
      const result = await db.updateItem({
        key: run(id),
        set: { status: 'X' },
        ifEquals: { status: 'CREATED' },
      });
      expect(result).toEqual({ ok: false, reason: 'CONDITION_FAILED' });
      expect(await db.getItem(run(id))).toBeUndefined();
    });

    it('add on a missing counter starts from zero; remove drops an attribute', async () => {
      const db = await makeDb();
      const id = unique();
      const key = { PK: `LIMITS-${id}`, SK: 'ACTIVE_RUNS' };
      await db.updateItem({ key, add: { activeRuns: 1 } });
      await db.updateItem({ key, add: { activeRuns: 1 }, set: { tmp: 'a' } });
      await db.updateItem({ key, remove: ['tmp'] });
      expect(await db.getItem(key)).toEqual({ ...key, activeRuns: 2 });
    });

    it('treats an undefined ifEquals value as attribute-must-not-exist', async () => {
      const db = await makeDb();
      const id = unique();
      await db.putItem({ ...run(id), status: 'CREATED' });
      const ok = await db.updateItem({
        key: run(id),
        set: { a: 1 },
        ifEquals: { cancelRequestedAt: undefined },
      });
      expect(ok.ok).toBe(true);
      await db.updateItem({ key: run(id), set: { cancelRequestedAt: 't' } });
      const no = await db.updateItem({
        key: run(id),
        set: { a: 2 },
        ifEquals: { cancelRequestedAt: undefined },
      });
      expect(no.ok).toBe(false);
    });

    it('transaction applies all writes atomically (terminal write plus counter decrement)', async () => {
      const db = await makeDb();
      const id = unique();
      const counter = { PK: `LIMITS-${id}`, SK: 'ACTIVE_RUNS' };
      await db.putItem({ ...counter, activeRuns: 1 });
      await db.putItem({ ...run(id), status: 'FINALIZING' });
      const result = await db.transactWrite([
        {
          kind: 'update',
          update: {
            key: run(id),
            set: { status: 'SUCCEEDED' },
            ifEquals: { status: 'FINALIZING' },
          },
        },
        { kind: 'update', update: { key: counter, add: { activeRuns: -1 } } },
      ]);
      expect(result).toEqual({ ok: true });
      expect(await db.getItem(run(id))).toMatchObject({ status: 'SUCCEEDED' });
      expect(await db.getItem(counter)).toMatchObject({ activeRuns: 0 });
    });

    it('a cancelled transaction changes nothing and reports one reason per write', async () => {
      const db = await makeDb();
      const id = unique();
      const counter = { PK: `LIMITS-${id}`, SK: 'ACTIVE_RUNS' };
      await db.putItem({ ...counter, activeRuns: 1 });
      await db.putItem({ ...run(id), status: 'FAILED' });
      const result = await db.transactWrite([
        { kind: 'update', update: { key: counter, add: { activeRuns: -1 } } },
        {
          kind: 'update',
          update: {
            key: run(id),
            set: { status: 'SUCCEEDED' },
            ifEquals: { status: 'FINALIZING' },
          },
        },
        { kind: 'put', item: { ...run(`new-${id}`), status: 'CREATED' }, ifNotExists: true },
      ]);
      expect(result).toEqual({ ok: false, reasons: ['NONE', 'CONDITION_FAILED', 'NONE'] });
      expect(await db.getItem(counter)).toMatchObject({ activeRuns: 1 });
      expect(await db.getItem(run(id))).toMatchObject({ status: 'FAILED' });
      expect(await db.getItem(run(`new-${id}`))).toBeUndefined();
    });

    it('a ConditionCheck on a Projects_Table item requires the item and the equality', async () => {
      const db = await makeDb();
      const id = unique();
      const project = { PK: `PROJECT#prj-${id}`, SK: 'META' };
      const write = { kind: 'check' as const, key: project, ifEquals: { deleting: undefined } };
      const target = { ...run(id), status: 'CREATED' };
      expect(
        await db.transactWrite([write, { kind: 'put', item: target, ifNotExists: true }]),
      ).toMatchObject({
        ok: false,
        reasons: ['CONDITION_FAILED', 'NONE'],
      });
      await db.putItem({ ...project, name: 'p' });
      expect(
        await db.transactWrite([write, { kind: 'put', item: target, ifNotExists: true }]),
      ).toEqual({ ok: true });
      await db.updateItem({ key: project, set: { deleting: true } });
      expect(
        await db.transactWrite([write, { kind: 'put', item: { ...run(`b-${id}`) } }]),
      ).toMatchObject({
        ok: false,
        reasons: ['CONDITION_FAILED', 'NONE'],
      });
    });

    it('queries GSI1 newest first, ProjectItemsIndex with status, and pages with a cursor', async () => {
      const db = await makeDb();
      const id = unique();
      const scenario = `SCENARIO#scn-${id}`;
      const projectItems = `PROJECTITEMS#prj-${id}`;
      for (const n of [1, 2, 3]) {
        await db.putItem({
          ...run(`${id}-${String(n)}`),
          status: 'CREATED',
          GSI1PK: scenario,
          GSI1SK: `STARTED#2026-01-0${String(n)}T00:00:00.000Z#run-${String(n)}`,
          ProjectItemsPK: projectItems,
        });
      }
      const first = await db.query({ index: 'GSI1', pk: scenario, forward: false, limit: 2 });
      expect(first.items.map((i) => i['PK'])).toEqual([`RUN#${id}-3`, `RUN#${id}-2`]);
      expect(first.cursor).toBeDefined();
      const second = await db.query({
        index: 'GSI1',
        pk: scenario,
        forward: false,
        limit: 2,
        ...(first.cursor === undefined ? {} : { cursor: first.cursor }),
      });
      expect(second.items.map((i) => i['PK'])).toEqual([`RUN#${id}-1`]);
      expect(second.cursor).toBeUndefined();
      const prefixed = await db.query({
        index: 'GSI1',
        pk: scenario,
        skPrefix: 'STARTED#2026-01-02',
      });
      expect(prefixed.items).toHaveLength(1);
      const byProject = await db.query({ index: 'ProjectItemsIndex', pk: projectItems });
      expect(byProject.items).toHaveLength(3);
      expect(byProject.items.every((i) => i['status'] === 'CREATED')).toBe(true);
    });

    it('queries by partition with a sort-key prefix', async () => {
      const db = await makeDb();
      const id = unique();
      const pk = `USER#${id}`;
      await db.putItem({ PK: pk, SK: 'RUNDAY#2026-01-01', runCount: 1 });
      await db.putItem({ PK: pk, SK: 'RUNDAY#2026-01-02', runCount: 2 });
      await db.putItem({ PK: pk, SK: 'OTHER#x' });
      const out = await db.query({ pk, skPrefix: 'RUNDAY#' });
      expect(out.items.map((i) => i['SK'])).toEqual(['RUNDAY#2026-01-01', 'RUNDAY#2026-01-02']);
    });
    it('ifBelow guards a counter: absent or below the limit passes, at the limit fails', async () => {
      const db = await makeDb();
      const id = unique();
      const key = { PK: `LIMITS-${id}`, SK: 'ACTIVE_RUNS' };
      const bump = () =>
        db.updateItem({
          key,
          add: { activeRuns: 1 },
          ifBelow: { attribute: 'activeRuns', limit: 2 },
        });
      expect((await bump()).ok).toBe(true);
      expect((await bump()).ok).toBe(true);
      expect((await bump()).ok).toBe(false);
      expect(await db.getItem(key)).toMatchObject({ activeRuns: 2 });
    });
    it('ifExpiredBefore replaces only an absent or expired record, inside a transaction', async () => {
      const db = await makeDb();
      const id = unique();
      const key = { PK: `IDEMP#${id}`, SK: 'RUNKEY#k' };
      const put = (n: number, now: number) =>
        db.transactWrite([
          { kind: 'put', item: { ...key, n, expiresAt: 1000 }, ifExpiredBefore: now },
        ]);
      expect(await put(1, 500)).toEqual({ ok: true });
      expect(await put(2, 500)).toEqual({ ok: false, reasons: ['CONDITION_FAILED'] });
      expect(await put(3, 1001)).toEqual({ ok: true });
      expect(await db.getItem(key)).toMatchObject({ n: 3 });
    });
    it('a ConditionCheck with unlessEquals passes for an absent or different value only', async () => {
      const db = await makeDb();
      const id = unique();
      const project = { PK: `PROJECT#prj-${id}`, SK: 'META' };
      const check = {
        kind: 'check' as const,
        key: project,
        ifEquals: {},
        unlessEquals: { deleting: true },
      };
      const marker = { ...run(id), status: 'CREATED' };
      await db.putItem({ ...project, deleting: false });
      expect(await db.transactWrite([check, { kind: 'put', item: marker }])).toEqual({ ok: true });
      await db.updateItem({ key: project, set: { deleting: true } });
      expect(await db.transactWrite([check, { kind: 'put', item: marker }])).toMatchObject({
        ok: false,
        reasons: ['CONDITION_FAILED', 'NONE'],
      });
    });
    it('reads a SCENARIO# partition like a project partition (versions live with the project)', async () => {
      const db = await makeDb();
      const id = unique();
      const key = { PK: `SCENARIO#scn-${id}`, SK: 'VERSION#v000001' };
      await db.putItem({ ...key, projectId: 'prj-x' });
      expect(await db.getItem(key, { consistent: true })).toMatchObject({ projectId: 'prj-x' });
      const out = await db.query({ pk: key.PK, limit: 1 });
      expect(out.items).toHaveLength(1);
    });
  });
}
