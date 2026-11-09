import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ID_PATTERNS, ID_PREFIXES } from '@simtj/contracts';
import { KeyExists } from '../../ports/blob.js';
import {
  JobStartFailed,
  TooManyRequestsException,
  UserNotFoundException,
} from '../../ports/services.js';
import { MemoryBlob } from './blob.js';
import { TestClock } from './clock.js';
import { FakeCognito } from './cognito.js';
import { MemoryDb } from './db.js';
import { FaultInjector, withFaults } from './faults.js';
import { UlidIds, seededPrng } from './ids.js';
import { FakeInvoker } from './invoker.js';
import { FakeJobs } from './jobs.js';
import { FakeParams } from './params.js';

describe('TestClock', () => {
  it('starts at a fixed instant, advances and refuses to go back', () => {
    const clock = new TestClock();
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
    clock.advanceSeconds(90);
    expect(clock.now().toISOString()).toBe('2026-01-01T00:01:30.000Z');
    expect(() => {
      clock.advanceMs(-1);
    }).toThrow(RangeError);
    expect(() => new TestClock('nope')).toThrow(RangeError);
  });
});

describe('UlidIds', () => {
  it('makes <prefix>-<26 lowercase ULID chars> that match the contract pattern', () => {
    const ids = new UlidIds(new TestClock(), seededPrng(7));
    for (const prefix of ID_PREFIXES) {
      const id = ids.next(prefix);
      expect(id).toMatch(new RegExp(`^${prefix}-[0-9a-z]{26}$`));
      expect(ID_PATTERNS[prefix].test(id)).toBe(true);
    }
  });

  it('is reproducible for one seed', () => {
    const a = new UlidIds(new TestClock(), seededPrng(3));
    const b = new UlidIds(new TestClock(), seededPrng(3));
    expect([a.next('prj'), a.next('prj')]).toEqual([b.next('prj'), b.next('prj')]);
  });

  it('property: IDs sort in creation order, also within one millisecond and across time', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 2, maxLength: 40 }),
        (advances) => {
          const clock = new TestClock();
          const ids = new UlidIds(clock, seededPrng(11));
          const made: string[] = [];
          for (const ms of advances) {
            clock.advanceMs(ms);
            made.push(ids.next('scn'));
          }
          expect([...made].sort()).toEqual(made);
          expect(new Set(made).size).toBe(made.length);
        },
      ),
    );
  });
});

describe('FakeParams', () => {
  it('reads the current value every time and counts reads', async () => {
    const params = new FakeParams();
    expect(await params.getNumber('maxStudyAreaKm2')).toBe(4);
    params.set('maxStudyAreaKm2', 2);
    expect(await params.getNumber('maxStudyAreaKm2')).toBe(2);
    expect(params.reads).toBe(2);
  });
});

describe('FakeJobs and FakeInvoker', () => {
  it('records a start and treats a repeated name with the same input as idempotent', async () => {
    const jobs = new FakeJobs();
    await jobs.start('networkPrep', 'area-1', { PROJECT_ID: 'prj-a' });
    await jobs.start('networkPrep', 'area-1', { PROJECT_ID: 'prj-a' });
    expect(jobs.started).toEqual([
      { machine: 'networkPrep', name: 'area-1', input: { PROJECT_ID: 'prj-a' } },
    ]);
  });

  it('fails a repeated name with a different input as JobStartFailed', async () => {
    const jobs = new FakeJobs();
    await jobs.start('demandBuild', 'dbuild-1', { A: '1' });
    await expect(jobs.start('demandBuild', 'dbuild-1', { A: '2' })).rejects.toBeInstanceOf(
      JobStartFailed,
    );
  });

  it('records deletion-worker invocations', async () => {
    const invoker = new FakeInvoker();
    await invoker.invokeDeletionWorker({ projectId: 'prj-a', correlationId: 'c', attemptId: 'x' });
    expect(invoker.invocations).toHaveLength(1);
  });
});

describe('FakeCognito', () => {
  const sub = '11111111-1111-4111-8111-111111111111';
  const make = (): FakeCognito => {
    const c = new FakeCognito({ pageSize: 2 });
    c.addUser({ username: sub, userSub: sub, email: 'a@example.test' });
    c.setGroups(sub, ['Planner']);
    return c;
  };

  it('returns a user, its groups and Enabled state', async () => {
    const c = make();
    expect(await c.adminGetUser(sub)).toEqual({
      username: sub,
      userSub: sub,
      email: 'a@example.test',
      enabled: true,
      userStatus: 'CONFIRMED',
    });
    expect(await c.adminListGroupsForUser(sub)).toEqual(['Planner']);
    c.setEnabled(sub, false);
    expect((await c.adminGetUser(sub))?.enabled).toBe(false);
  });

  it('returns null for an unknown user in adminGetUser and throws UserNotFoundException for groups', async () => {
    const c = make();
    expect(await c.adminGetUser('nobody')).toBeNull();
    await expect(c.adminListGroupsForUser('nobody')).rejects.toBeInstanceOf(UserNotFoundException);
  });

  it('pages listUsers and filters by group and email', async () => {
    const c = new FakeCognito({ pageSize: 2 });
    for (const n of ['a', 'b', 'c']) {
      c.addUser({ username: n, userSub: n, email: `${n}@example.test` });
    }
    c.setGroups('c', ['Admin']);
    const p1 = await c.listUsers();
    expect(p1.users.map((u) => u.username)).toEqual(['a', 'b']);
    const p2 = await c.listUsers(undefined, p1.nextToken);
    expect(p2.users.map((u) => u.username)).toEqual(['c']);
    expect(p2.nextToken).toBeUndefined();
    expect((await c.listUsers({ group: 'Admin' })).users.map((u) => u.username)).toEqual(['c']);
    expect((await c.listUsers({ email: 'b@example.test' })).users.map((u) => u.username)).toEqual([
      'b',
    ]);
  });

  it('injects throttling for a method, optionally for one username, a limited number of times', async () => {
    const c = make();
    c.throttle('adminGetUser', { username: sub });
    await expect(c.adminGetUser(sub)).rejects.toBeInstanceOf(TooManyRequestsException);
    expect(await c.adminGetUser(sub)).not.toBeNull(); // only once
    c.injectFailure('adminListGroupsForUser', new UserNotFoundException(), { times: 2 });
    await expect(c.adminListGroupsForUser(sub)).rejects.toBeInstanceOf(UserNotFoundException);
    await expect(c.adminListGroupsForUser(sub)).rejects.toBeInstanceOf(UserNotFoundException);
    expect(await c.adminListGroupsForUser(sub)).toEqual(['Planner']);
  });
});

describe('FaultInjector', () => {
  it('fails exactly the k-th call of one method and then recovers', async () => {
    const injector = new FaultInjector();
    const db = withFaults('db', new MemoryDb({ clock: new TestClock() }), injector);
    injector.failNth('db.put', 2);
    await db.put({ PK: 'a', SK: 'a' });
    await expect(db.put({ PK: 'b', SK: 'b' })).rejects.toThrow('injected fault');
    await db.put({ PK: 'c', SK: 'c' });
    expect(injector.count('db.put')).toBe(3);
    expect(await db.get({ PK: 'b', SK: 'b' })).toBeNull();
  });

  it('counts across a whole port and across all ports', async () => {
    const clock = new TestClock();
    const injector = new FaultInjector();
    const db = withFaults('db', new MemoryDb({ clock }), injector);
    const blob = withFaults('blob', new MemoryBlob({ clock }), injector);
    injector.failNth('*', 3, new KeyExists());
    await db.get({ PK: 'a', SK: 'a' });
    await blob.get('k');
    await expect(db.get({ PK: 'a', SK: 'a' })).rejects.toBeInstanceOf(KeyExists);
  });

  it('Requirement 13.4: a failed DynamoDB write leaves the S3 object and no item pointing at it', async () => {
    const clock = new TestClock();
    const injector = new FaultInjector();
    const rawDb = new MemoryDb({ clock });
    const db = withFaults('db', rawDb, injector);
    const blob = new MemoryBlob({ clock });
    injector.failNth('db.put', 1);
    await blob.putImmutable('projects/p/x.json', new Uint8Array([1]), 'application/json');
    await expect(db.put({ PK: 'PROJECT#p', SK: 'X', key: 'projects/p/x.json' })).rejects.toThrow();
    expect(blob.currentKeys()).toEqual(['projects/p/x.json']);
    expect(rawDb.items()).toEqual([]);
  });

  it('rejects k below 1', () => {
    expect(() => {
      new FaultInjector().failNth('db', 0);
    }).toThrow(RangeError);
  });
});
