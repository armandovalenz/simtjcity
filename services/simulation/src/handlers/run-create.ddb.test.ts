// Environment-dependent: runs against DynamoDB Local (`pnpm --filter @simtj/simulation test:ddb`).
// The Step Functions and S3 ports are the labelled in-memory stubs; DynamoDB is real.
import fc from 'fast-check';
import { MAX_SEED, TERMINAL_RUN_STATUSES, type Run } from '@simtj/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createdRun } from '../../test/fakes.js';
import { createStack, type LocalStack } from '../../test/local/tables.js';
import {
  DEFAULT_LIMITS,
  PROJECT_ID,
  SCENARIO_ID,
  createRunBody,
  makeApi,
  parseJson,
  postRun,
  type Api,
} from '../../test/world.js';
import { bodyHash } from '../api/idempotency.js';
import type { Db } from '../ports/db.js';
import { transition } from '../lifecycle/transition.js';
import {
  activeRunsKey,
  buildRunItem,
  dayCounterKey,
  idempotencyRecordKey,
  runFromItem,
  runKey,
} from '../store/items.js';
import { runCreate } from './run-create.js';

const ADMIN = { groups: ['simtj-admin'] };
const BIG = '100000';
const DAY = '2026-01-01';

let stack: LocalStack;
let iteration = 0;

beforeAll(async () => {
  stack = await createStack();
});
afterAll(async () => {
  await stack.destroy();
});

/** A UUID-shaped, unique-per-(iteration, index) Cognito sub. */
const subOf = (iter: number, index: number): string =>
  `${iter.toString(16).padStart(8, '0')}-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;

const keyOf = (iter: number, index: number): string =>
  `idem-${iter.toString().padStart(6, '0')}-${index.toString().padStart(4, '0')}-abcdef`;

const isTerminal = (status: Run['status']): boolean =>
  (TERMINAL_RUN_STATUSES as readonly string[]).includes(status);

/** All runs of the scenario created by `sub`, read through GSI1. */
async function runsBy(db: Db, sub: string): Promise<Run[]> {
  const out: Run[] = [];
  let cursor: string | undefined;
  do {
    const page = await db.query({
      index: 'GSI1',
      pk: `SCENARIO#${SCENARIO_ID}`,
      ...(cursor === undefined ? {} : { cursor }),
    });
    out.push(...page.items.map(runFromItem).filter((r) => r.createdBy === sub));
    cursor = page.cursor;
  } while (cursor !== undefined);
  return out;
}

const inputObjects = (api: Api): string[] =>
  [...api.objects.objects.keys()].filter((k) => k.endsWith('/inputs/run-input.json'));

const optional = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const bodyArb = fc
  .record({
    seed: optional(fc.integer({ min: 0, max: MAX_SEED })),
    durationSeconds: optional(fc.integer({ min: 60, max: 7200 })),
    telemetry: optional(fc.boolean()),
  })
  .map((b) =>
    createRunBody(Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined))),
  );

describe('Feature: simulation-lifecycle', () => {
  it('property 1: Concurrent identical run requests create exactly one run (DDB) (Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.11)', async () => {
    await fc.assert(
      fc.asyncProperty(
        bodyArb,
        bodyArb,
        fc.array(fc.boolean(), { minLength: 1, maxLength: 20 }),
        fc.boolean(),
        async (bodyA, bodyB, assignment, mixed) => {
          const iter = iteration++;
          const sub = subOf(iter, 0);
          const key = keyOf(iter, 0);
          const api = await makeApi({
            db: stack.db,
            limits: { ...DEFAULT_LIMITS, maxConcurrentRuns: BIG, maxRunsPerUserPerDay: BIG },
          });
          // Identical batch, or a batch that mixes two bodies under one key.
          const bodies = assignment.map((useB) => (mixed && useB ? bodyB : bodyA));
          const results = await Promise.all(
            bodies.map((body) => runCreate(api.deps, postRun(body, { sub, key, ...ADMIN }))),
          );

          const created = results.filter((r) => r.statusCode === 202);
          const replayed = results.filter((r) => r.statusCode === 200);
          const conflicts = results.filter((r) => r.statusCode === 409);
          expect(created).toHaveLength(1);
          expect(created.length + replayed.length + conflicts.length).toBe(results.length);
          for (const c of conflicts) {
            expect(parseJson<{ code: string }>(c).code).toBe('IDEMPOTENCY_CONFLICT');
          }
          const winner = parseJson<Run>(created[0] as (typeof results)[number]);
          for (const r of replayed) expect(parseJson<Run>(r).runId).toBe(winner.runId);

          // Same body as the winner's: success; a different body: conflict (1.7).
          const winnerIndex = results.indexOf(created[0] as (typeof results)[number]);
          const winnerHash = bodyHash(bodies[winnerIndex]);
          bodies.forEach((body, i) => {
            const status = (results[i] as (typeof results)[number]).statusCode;
            expect(status === 409).toBe(bodyHash(body) !== winnerHash);
          });

          // Exactly one Run item, one record, one execution, one counter step.
          const runs = await runsBy(stack.db, sub);
          expect(runs.map((r) => r.runId)).toEqual([winner.runId]);
          expect(
            await stack.db.getItem(idempotencyRecordKey(sub, key), { consistent: true }),
          ).toMatchObject({
            runId: winner.runId,
          });
          expect(api.sfn.executions.size).toBe(1);
          expect(api.callLog.ofKind('sfn.start').filter((e) => e.created)).toHaveLength(1);
          expect(
            (await stack.db.getItem(dayCounterKey(sub, DAY), { consistent: true }))?.['runCount'],
          ).toBe(1);

          // The input object is written before the transaction, and none survives without a Run.
          const firstPut = api.callLog.indexOf('s3.put');
          const firstTransaction = api.callLog.indexOf('db.transact');
          expect(firstPut).toBeGreaterThanOrEqual(0);
          expect(firstPut).toBeLessThan(firstTransaction);
          expect(inputObjects(api)).toHaveLength(1);
          expect(inputObjects(api)[0]).toContain(`/runs/${winner.runId}/inputs/`);
        },
      ),
    );
  });

  it('property 6: Concurrent admissions never exceed the limits (DDB) (Validates: Requirements 7.5, 7.6, 7.8)', async () => {
    const plan = fc
      .record({
        max: fc.integer({ min: 1, max: 5 }),
        daily: fc.integer({ min: 1, max: 5 }),
        callers: fc.integer({ min: 1, max: 4 }),
        callers_of: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 20 }),
        existing: fc.integer({ min: 0, max: 5 }),
        terminate: fc.integer({ min: 0, max: 5 }),
      })
      .map((p) => ({
        ...p,
        existing: Math.min(p.existing, p.max),
        terminate: Math.min(p.terminate, p.existing, p.max),
        callers_of: p.callers_of.map((c) => c % p.callers),
      }));

    await fc.assert(
      fc.asyncProperty(plan, async (p) => {
        const iter = iteration++;
        const api = await makeApi({
          db: stack.db,
          limits: {
            ...DEFAULT_LIMITS,
            maxConcurrentRuns: String(p.max),
            maxRunsPerUserPerDay: String(p.daily),
          },
        });
        // `existing` runs already in a Non_Terminal_Status; the counter starts at that count.
        const existingIds = Array.from(
          { length: p.existing },
          (_, i) => `run-pre-${String(iter)}-${String(i)}`,
        );
        for (const id of existingIds) {
          await stack.db.putItem(
            buildRunItem(
              createdRun(id, {
                projectId: PROJECT_ID,
                scenarioId: SCENARIO_ID,
                createdBy: subOf(iter, 99),
              }),
            ),
          );
        }
        await stack.db.putItem({ ...activeRunsKey(), activeRuns: p.existing });

        const admissions = p.callers_of.map((caller, i) =>
          runCreate(
            api.deps,
            postRun(undefined, { sub: subOf(iter, caller), key: keyOf(iter, i), ...ADMIN }),
          ),
        );
        const terminals = existingIds.slice(0, p.terminate).map((runId) =>
          transition(
            { db: stack.db, clock: api.clock, events: api.events, log: api.log },
            {
              runId,
              from: 'CREATED',
              to: 'CANCELLED',
              correlationId: '11111111-2222-3333-4444-555555555555',
            },
          ),
        );
        const [results] = await Promise.all([Promise.all(admissions), Promise.all(terminals)]);

        const accepted = results.flatMap((r, i) =>
          r.statusCode === 202 ? [{ i, run: parseJson<Run>(r) }] : [],
        );
        const rejected = results.flatMap((r, i) => (r.statusCode === 429 ? [i] : []));
        expect(accepted.length + rejected.length).toBe(results.length);

        // The number of runs in a Non_Terminal_Status never exceeds the limit, and the counter agrees.
        const all = [...existingIds, ...accepted.map((a) => a.run.runId)];
        let nonTerminal = 0;
        for (const id of all) {
          const item = await stack.db.getItem(runKey(id), { consistent: true });
          if (item !== undefined && !isTerminal(runFromItem(item).status)) nonTerminal += 1;
        }
        const active = (await stack.db.getItem(activeRunsKey(), { consistent: true }))?.[
          'activeRuns'
        ];
        expect(nonTerminal).toBeLessThanOrEqual(p.max);
        expect(active).toBe(nonTerminal);

        // No caller creates more than the daily limit; the day counter equals what they created.
        const perCaller = new Map<number, number>();
        for (const a of accepted) {
          const caller = p.callers_of[a.i] as number;
          perCaller.set(caller, (perCaller.get(caller) ?? 0) + 1);
        }
        for (let c = 0; c < p.callers; c += 1) {
          const count = perCaller.get(c) ?? 0;
          expect(count).toBeLessThanOrEqual(p.daily);
          const stored = (
            await stack.db.getItem(dayCounterKey(subOf(iter, c), DAY), { consistent: true })
          )?.['runCount'];
          expect(stored ?? 0).toBe(count);
          expect((await runsBy(stack.db, subOf(iter, c))).length).toBe(count);
        }

        // A rejected admission leaves no record and no input object; accepted ones leave one each.
        for (const i of rejected) {
          const caller = p.callers_of[i] as number;
          expect(parseJson<{ code: string }>(results[i] as (typeof results)[number]).code).toBe(
            'RATE_LIMITED',
          );
          expect(
            await stack.db.getItem(idempotencyRecordKey(subOf(iter, caller), keyOf(iter, i)), {
              consistent: true,
            }),
          ).toBeUndefined();
        }
        expect(inputObjects(api)).toHaveLength(accepted.length);
        expect(api.sfn.executions.size).toBe(accepted.length);

        // Without terminal transitions the counters only grow, so every rejection is explained
        // by a full counter at the end: the global one or the caller's own.
        if (p.terminate === 0) {
          for (const i of rejected) {
            const caller = p.callers_of[i] as number;
            expect(active === p.max || (perCaller.get(caller) ?? 0) === p.daily).toBe(true);
          }
        }
      }),
    );
  });
});

describe('POST /runs against DynamoDB Local', () => {
  it('geo X-19: deleting set between the access check and the transaction gives 404 and leaves nothing', async () => {
    const local = await createStack();
    try {
      await local.db.putItem({ ...activeRunsKey(), activeRuns: 0 });
      const racing: Db = {
        getItem: (k, o) => local.db.getItem(k, o),
        putItem: (i, o) => local.db.putItem(i, o),
        updateItem: (u) => local.db.updateItem(u),
        query: (q) => local.db.query(q),
        transactWrite: async (writes) => {
          // The deletion starts after the project was read as visible.
          await local.db.updateItem({
            key: { PK: `PROJECT#${PROJECT_ID}`, SK: 'META' },
            set: { deleting: true },
          });
          return local.db.transactWrite(writes);
        },
      };
      const api = await makeApi({ db: racing });
      const sub = subOf(7_000_000, 0);
      const result = await runCreate(api.deps, postRun(undefined, { sub, ...ADMIN }));
      expect(result.statusCode).toBe(404);
      expect(parseJson<{ message: string }>(result).message).toBe('Not found.');
      expect(await runsBy(local.db, sub)).toEqual([]);
      expect(
        await local.db.getItem(idempotencyRecordKey(sub, 'idem-0123456789abcdef'), {
          consistent: true,
        }),
      ).toBeUndefined();
      expect(await local.db.getItem(activeRunsKey(), { consistent: true })).toMatchObject({
        activeRuns: 0,
      });
      expect(await local.db.getItem(dayCounterKey(sub, DAY), { consistent: true })).toBeUndefined();
      expect(inputObjects(api)).toEqual([]);
      expect(
        api.callLog.entries.filter((e) => e.kind.startsWith('s3.')).map((e) => e.kind),
      ).toEqual(['s3.put', 's3.delete']);
      expect(api.sfn.executions.size).toBe(0);
    } finally {
      await local.destroy();
    }
  });
});
