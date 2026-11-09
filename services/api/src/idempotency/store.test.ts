import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../adapters/memory/db.js';
import { TestClock } from '../adapters/memory/clock.js';
import { ConditionFailed } from '../ports/db.js';
import { idempotencyRecordKey } from '../store/items.js';
import { decideIdempotency, type GateDecision, type IdemRecord } from './gate.js';
import {
  acquireLock,
  completeIdempotency,
  loadIdempotencyRecord,
  saveReservedIds,
} from './store.js';

const SUB = '11111111-1111-4111-8111-111111111111';
const KEY = 'idem-0123456789abcdef';
const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

const setup = () => {
  const clock = new TestClock();
  const db = new MemoryDb({ clock });
  const nowS = (): number => Math.floor(clock.now().getTime() / 1000);
  return { clock, db, nowS };
};

describe('memory Db conditions or / lessThan', () => {
  it('or passes when any branch holds; lessThan needs a number below the bound', async () => {
    const { db } = setup();
    const cond = {
      kind: 'or',
      conditions: [
        { kind: 'attributeNotExists', attribute: 'PK' },
        { kind: 'lessThan', attribute: 'n', value: 10 },
      ],
    } as const;
    const key = { PK: 'X#1', SK: 'S' };
    await db.put({ ...key, n: 5 }, cond); // absent
    await db.put({ ...key, n: 9 }, cond); // 5 < 10
    await db.put({ ...key, n: 20 }, cond); // 9 < 10
    await expect(db.put({ ...key, n: 1 }, cond)).rejects.toBeInstanceOf(ConditionFailed); // 20
    await db.put({ ...key, n: 'text' }, { kind: 'or', conditions: [] }).catch(() => undefined);
    expect((await db.get(key))?.['n']).toBe(20);
  });
});

describe('acquireLock', () => {
  it('writes IN_PROGRESS with lock now+60 s and expiresAt now+86,400 s', async () => {
    const { db, nowS } = setup();
    const now = nowS();
    const r = await acquireLock(db, {
      sub: SUB,
      idempotencyKey: KEY,
      requestHash: H1,
      nowEpochS: now,
      reserved: {},
      observed: null,
      takeover: false,
    });
    expect(r).toEqual({ acquired: true, lockExpiresAt: now + 60 });
    expect(await loadIdempotencyRecord(db, SUB, KEY)).toEqual({
      state: 'IN_PROGRESS',
      requestHash: H1,
      reserved: {},
      lockExpiresAt: now + 60,
      expiresAt: now + 86_400,
    });
    const item = await db.get(idempotencyRecordKey(SUB, KEY));
    expect(item?.['ProjectItemsPK']).toBeUndefined();
  });

  it('a second fresh acquire loses while the record is live, and wins once it has expired', async () => {
    const { db, clock, nowS } = setup();
    const args = {
      sub: SUB,
      idempotencyKey: KEY,
      requestHash: H1,
      reserved: {},
      observed: null,
      takeover: false,
    };
    await acquireLock(db, { ...args, nowEpochS: nowS() });
    expect(await acquireLock(db, { ...args, nowEpochS: nowS() })).toEqual({ acquired: false });
    clock.advanceSeconds(86_401);
    // TTL: the expired item is absent; the condition also holds through `expiresAt < :now`.
    expect((await acquireLock(db, { ...args, nowEpochS: nowS() })).acquired).toBe(true);
  });

  it('the `lessThan` branch admits a fresh put over an expired record that TTL has not removed', async () => {
    const { db, nowS } = setup();
    const now = nowS();
    // Stored with a stale numeric expiresAt but read by the condition as expired.
    await db.put({
      ...idempotencyRecordKey(SUB, KEY),
      state: 'COMPLETED',
      requestHash: H1,
      status: 200,
      body: '{}',
      expiresAt: now + 5,
    });
    const late = now + 10; // caller's clock is ahead of the db clock
    expect(
      (
        await acquireLock(db, {
          sub: SUB,
          idempotencyKey: KEY,
          requestHash: H2,
          nowEpochS: late,
          reserved: {},
          observed: null,
          takeover: false,
        })
      ).acquired,
    ).toBe(true);
  });

  it('only one of two concurrent takeovers of a RETRYABLE record wins and the winner keeps reserved IDs', async () => {
    const { db, nowS } = setup();
    const now = nowS();
    const first = await acquireLock(db, {
      sub: SUB,
      idempotencyKey: KEY,
      requestHash: H1,
      nowEpochS: now,
      reserved: {},
      observed: null,
      takeover: false,
    });
    if (!first.acquired) throw new Error('setup');
    await saveReservedIds(db, {
      sub: SUB,
      idempotencyKey: KEY,
      lockExpiresAt: first.lockExpiresAt,
      reserved: { projectId: 'prj-01' },
    });
    await completeIdempotency(db, {
      sub: SUB,
      idempotencyKey: KEY,
      lockExpiresAt: first.lockExpiresAt,
      outcome: { status: 503, body: '{}', retryable: true },
    });
    const observed = await loadIdempotencyRecord(db, SUB, KEY);
    expect(observed?.state).toBe('RETRYABLE');
    const d = decideIdempotency(observed, H1, now + 1);
    if (d.kind !== 'PROCEED') throw new Error('expected PROCEED');
    const args = {
      sub: SUB,
      idempotencyKey: KEY,
      requestHash: H1,
      nowEpochS: now + 1,
      reserved: d.reserved,
      observed,
      takeover: true,
    };
    const [a, b] = await Promise.all([acquireLock(db, args), acquireLock(db, args)]);
    expect([a.acquired, b.acquired].filter(Boolean)).toHaveLength(1);
    const after = await loadIdempotencyRecord(db, SUB, KEY);
    expect(after).toMatchObject({
      state: 'IN_PROGRESS',
      reserved: { projectId: 'prj-01' },
      expiresAt: now + 86_400,
    });
  });
});

describe('completeIdempotency', () => {
  const lock = async (db: MemoryDb, now: number) => {
    const r = await acquireLock(db, {
      sub: SUB,
      idempotencyKey: KEY,
      requestHash: H1,
      nowEpochS: now,
      reserved: {},
      observed: null,
      takeover: false,
    });
    if (!r.acquired) throw new Error('setup');
    return r.lockExpiresAt;
  };

  it('2xx and non-retryable 4xx become COMPLETED with status and body', async () => {
    const { db, nowS } = setup();
    const lockExpiresAt = await lock(db, nowS());
    expect(
      await completeIdempotency(db, {
        sub: SUB,
        idempotencyKey: KEY,
        lockExpiresAt,
        outcome: { status: 404, body: '{"e":1}', retryable: false },
      }),
    ).toBe(true);
    expect(await loadIdempotencyRecord(db, SUB, KEY)).toEqual({
      state: 'COMPLETED',
      requestHash: H1,
      status: 404,
      body: '{"e":1}',
      expiresAt: nowS() + 86_400,
    });
  });

  it('a retryable failure becomes RETRYABLE', async () => {
    const { db, nowS } = setup();
    const lockExpiresAt = await lock(db, nowS());
    await completeIdempotency(db, {
      sub: SUB,
      idempotencyKey: KEY,
      lockExpiresAt,
      outcome: { status: 500, body: '{}', retryable: true },
    });
    expect((await loadIdempotencyRecord(db, SUB, KEY))?.state).toBe('RETRYABLE');
  });

  it('a request that lost its lock cannot complete, and a missing record is not created', async () => {
    const { db, nowS } = setup();
    const lockExpiresAt = await lock(db, nowS());
    const outcome = { status: 201, body: '{}', retryable: false };
    expect(
      await completeIdempotency(db, {
        sub: SUB,
        idempotencyKey: KEY,
        lockExpiresAt: lockExpiresAt + 1,
        outcome,
      }),
    ).toBe(false);
    expect(
      await completeIdempotency(db, {
        sub: SUB,
        idempotencyKey: 'other-0123456789abcdef',
        lockExpiresAt,
        outcome,
      }),
    ).toBe(false);
    expect(await loadIdempotencyRecord(db, SUB, 'other-0123456789abcdef')).toBeNull();
    expect((await loadIdempotencyRecord(db, SUB, KEY))?.state).toBe('IN_PROGRESS');
  });
});

// --- Property 11 ------------------------------------------------------------

type Outcome =
  | { kind: 'DONE'; body: string }
  | { kind: 'REPLAY'; body: string }
  | { kind: 'CONFLICT' }
  | { kind: 'BUSY' }
  | { kind: 'LOST' }
  | { kind: 'CRASHED' };

/**
 * One request as a list of steps, so a schedule can interleave requests:
 * load+decide, acquire, reserve, create the resource, complete. The "resource" is an
 * item put under `attribute_not_exists`, the oracle for "resource created".
 */
function makeRequest(db: MemoryDb, clock: TestClock, id: number, hash: string, crash: boolean) {
  const nowS = (): number => Math.floor(clock.now().getTime() / 1000);
  let observed: IdemRecord | null = null;
  let decision: GateDecision | undefined;
  let lock = 0;
  let resourceId = '';
  let outcome: Outcome | undefined;
  const steps: (() => Promise<void>)[] = [
    async () => {
      observed = await loadIdempotencyRecord(db, SUB, KEY);
      decision = decideIdempotency(observed, hash, nowS());
      if (decision.kind === 'REPLAY') outcome = { kind: 'REPLAY', body: decision.body };
      else if (decision.kind === 'CONFLICT' || decision.kind === 'BUSY')
        outcome = { kind: decision.kind };
    },
    async () => {
      if (decision?.kind !== 'PROCEED') return;
      const r = await acquireLock(db, {
        sub: SUB,
        idempotencyKey: KEY,
        requestHash: hash,
        nowEpochS: nowS(),
        reserved: decision.reserved,
        observed,
        takeover: decision.takeover,
      });
      if (r.acquired) lock = r.lockExpiresAt;
      else outcome = { kind: 'LOST' };
    },
    async () => {
      if (decision?.kind !== 'PROCEED' || outcome !== undefined) return;
      const reservedId = decision.reserved['resourceId'];
      resourceId = reservedId ?? `res-${String(id)}`;
      if (reservedId === undefined) {
        const ok = await saveReservedIds(db, {
          sub: SUB,
          idempotencyKey: KEY,
          lockExpiresAt: lock,
          reserved: { resourceId },
        });
        if (!ok) outcome = { kind: 'LOST' };
      }
    },
    async () => {
      if (decision?.kind !== 'PROCEED' || outcome !== undefined) return;
      try {
        await db.put(
          { PK: 'RES#1', SK: `ID#${resourceId}`, resourceId },
          { kind: 'attributeNotExists', attribute: 'PK' },
        );
      } catch (e) {
        if (!(e instanceof ConditionFailed)) throw e;
      }
      if (crash) outcome = { kind: 'CRASHED' };
    },
    async () => {
      if (decision?.kind !== 'PROCEED' || outcome !== undefined) return;
      const body = `{"resourceId":"${resourceId}"}`;
      const ok = await completeIdempotency(db, {
        sub: SUB,
        idempotencyKey: KEY,
        lockExpiresAt: lock,
        outcome: { status: 201, body, retryable: false },
      });
      outcome = ok ? { kind: 'DONE', body } : { kind: 'LOST' };
    },
  ];
  return {
    steps,
    hash,
    outcome: () => outcome,
    created: () => decision?.kind === 'PROCEED' && resourceId !== '',
  };
}

describe('Property 11: repeated and concurrent creations with one key create exactly one resource', () => {
  it('Property 11 (gate and store, interleaved); Validates: Requirements 12.6, 12.3, 12.4', async () => {
    const requestArb = fc.record({ hash: fc.constantFrom(H1, H2), crash: fc.boolean() });
    await fc.assert(
      fc.asyncProperty(
        fc.array(requestArb, { minLength: 2, maxLength: 6 }),
        fc.array(fc.tuple(fc.nat(), fc.constantFrom(0, 0, 61)), { minLength: 40, maxLength: 80 }),
        async (reqs, schedule) => {
          const { db, clock } = setup();
          const requests = reqs.map((r, i) => makeRequest(db, clock, i, r.hash, r.crash));
          const next = requests.map(() => 0);
          const run = async (i: number): Promise<void> => {
            const n = next[i] ?? 0;
            const step = requests[i]?.steps[n];
            if (step === undefined) return;
            next[i] = n + 1;
            await step();
          };
          for (const [pick, advance] of schedule) {
            if (advance > 0) clock.advanceSeconds(advance);
            await run(pick % requests.length);
          }
          // Drain what is left, round-robin.
          for (let round = 0; round < 5; round += 1) {
            for (let i = 0; i < requests.length; i += 1) await run(i);
          }

          const resources = db.items().filter((item) => item['PK'] === 'RES#1');
          expect(resources.length).toBeLessThanOrEqual(1);
          const record = await loadIdempotencyRecord(db, SUB, KEY);
          const done = requests.filter((r) => r.outcome()?.kind === 'DONE');
          if (resources.length === 1) {
            expect(record).not.toBeNull();
            // Only requests with the winning hash created it.
            for (const r of requests.filter((x) => x.created()))
              expect(r.hash).toBe(record?.requestHash);
          }
          // Every completed or replayed same-body response is identical to the first completed one.
          const bodies = requests.flatMap((r) => {
            const o = r.outcome();
            return o?.kind === 'DONE' || o?.kind === 'REPLAY' ? [o.body] : [];
          });
          expect(new Set(bodies).size).toBeLessThanOrEqual(1);
          if (bodies.length > 0 && resources.length === 1) {
            expect(bodies[0]).toBe(`{"resourceId":"${String(resources[0]?.['resourceId'])}"}`);
          }
          // A different hash is never completed or replayed against the winner.
          for (const r of requests) {
            const o = r.outcome();
            if (record !== null && r.hash !== record.requestHash) {
              expect(o?.kind === 'DONE' || o?.kind === 'REPLAY').toBe(false);
            }
          }
          expect(done.length === 0 || resources.length === 1).toBe(true);
        },
      ),
    );
  });
});
