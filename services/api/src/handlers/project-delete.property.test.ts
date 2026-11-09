import {
  ERROR_CODE_TABLE,
  projectDeletionExpiresAt,
  projectDeletionRecordKey,
  type UtcTimestamp,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FaultInjector, withFaults } from '../adapters/memory/faults.js';
import { seedWorld } from '../../test/support/deletion-world.js';
import { ADMIN_SUB, asAdmin, harness, json, seedProject } from '../../test/support/harness.js';
import { deleteProject } from '../domain/project-deletion.js';
import type { Blob } from '../ports/blob.js';
import type { Db } from '../ports/db.js';
import { fromItem, projectDeletionRecordToItem, projectKey } from '../store/items.js';
import { createProjectDeleteRoutes } from './project-delete-api.js';
import { runProjectDeletion } from './project-delete-worker.js';

const MAX = 900;
const T0 = '2026-01-01T00:00:00.000Z';
const routes = createProjectDeleteRoutes(() => Promise.resolve(MAX));
const del = routes['DELETE /projects/{projectId}'];
const getDeletion = routes['GET /projects/{projectId}/deletion'];

// Project IDs, two of which are string prefixes of another.
const IDS = ['prj-01aa', 'prj-01aab', 'prj-01aabc'] as const;
const TERMINAL = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;
const ANY_STATUS = [...TERMINAL, 'RUNNING', 'QUEUED', 'CREATED'] as const;

const worldArb = fc.record({
  objects: fc.nat({ max: 4 }),
  versions: fc.nat({ max: 3 }),
  areas: fc.nat({ max: 2 }),
  runs: fc.array(fc.constantFrom(...ANY_STATUS), { maxLength: 3 }),
});

const FAULT_TARGETS = [
  'db.batchDelete',
  'db.delete',
  'db.update',
  'db.transact',
  'blob.deleteCurrent',
] as const;

type Rank = 0 | 1 | 2;
type Event =
  | { readonly kind: 'read' }
  | { readonly kind: 'delete'; readonly rank: Rank; readonly round: number }
  | {
      readonly kind: 'deleted';
      readonly what: 'item' | 'object';
      readonly id: string;
      readonly round: number;
    };

/** Innermost recorder: sees only calls that really executed. */
function record<T extends object>(
  port: T,
  events: Event[],
  round: () => number,
  names: { read: readonly string[]; targetProjectKey: string },
): T {
  return new Proxy(port, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string') return value;
      return (...args: unknown[]): unknown => {
        if (names.read.includes(prop)) events.push({ kind: 'read' });
        if (prop === 'batchDelete') {
          events.push({ kind: 'delete', rank: 0, round: round() });
          const [table, keys] = args as [string, { PK: string; SK: string }[]];
          for (const k of keys) {
            events.push({
              kind: 'deleted',
              what: 'item',
              id: `${table}|${k.PK}|${k.SK}`,
              round: round(),
            });
          }
        } else if (prop === 'deleteCurrent') {
          events.push({ kind: 'delete', rank: 1, round: round() });
          for (const k of args[0] as string[]) {
            events.push({ kind: 'deleted', what: 'object', id: k, round: round() });
          }
        } else if (prop === 'delete' && names.targetProjectKey !== '') {
          const key = args[0] as { PK: string; SK: string };
          if (`${key.PK}|${key.SK}` === names.targetProjectKey) {
            events.push({ kind: 'delete', rank: 2, round: round() });
            events.push({
              kind: 'deleted',
              what: 'item',
              id: `projects|${key.PK}|${key.SK}`,
              round: round(),
            });
          }
        }
        return Reflect.apply(value, target, args);
      };
    },
  });
}

describe('Project deletion properties', () => {
  it('Property 35: A cascade with faults and restarts removes exactly one project. Validates: Requirements 29.21, 29.7, 29.11, 29.12, 29.13, 29.15, 29.16, 29.17', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          worlds: fc.array(worldArb, { minLength: 2, maxLength: 3 }),
          target: fc.nat({ max: 2 }),
          faults: fc.array(
            fc.record({
              target: fc.constantFrom(...FAULT_TARGETS),
              k: fc.integer({ min: 1, max: 6 }),
            }),
            { maxLength: 3 },
          ),
          staleIndex: fc.boolean(),
          expireFirstWorker: fc.boolean(),
          duplicateWorker: fc.boolean(),
        }),
        async (scenario) => {
          const h = harness();
          const targetId = IDS[scenario.target % scenario.worlds.length] as string;
          const worlds = scenario.worlds.map((w, i) => ({ id: IDS[i] as string, ...w }));
          for (const w of worlds) {
            await seedWorld(h, w.id, T0, {
              ...w,
              // The target has no active run (29.4); other projects may.
              runs:
                w.id === targetId
                  ? w.runs.filter((s) => (TERMINAL as readonly string[]).includes(s))
                  : w.runs,
            });
          }
          h.ports.clock.advanceSeconds(5);
          if (scenario.staleIndex) h.ports.db.setProjectItemsIndexLagMs(1000);

          const ownedByTarget = (item: Readonly<Record<string, unknown>>): boolean =>
            item['ProjectItemsPK'] === `PROJECTITEMS#${targetId}` ||
            item['PK'] === `PROJECTDELETION#${targetId}`;
          const otherItems = (table: 'projects' | 'simulations') =>
            h.ports.db.items(table).filter((i) => !ownedByTarget(i));
          const otherObjects = () =>
            h.ports.blob
              .currentKeys()
              .filter((k) => !k.startsWith(`projects/${targetId}/`))
              .map((k) => [k, h.ports.blob.versionsOf(k)] as const);
          const before = {
            projects: otherItems('projects'),
            simulations: otherItems('simulations'),
            objects: otherObjects(),
            targetVersions: h.ports.blob
              .currentKeys()
              .filter((k) => k.startsWith(`projects/${targetId}/`))
              .map((k) => [k, h.ports.blob.versionsOf(k).map((v) => v.versionId)] as const),
          };

          const events: Event[] = [];
          let round = 0;
          const projectKeyId = `${projectKey(targetId).PK}|${projectKey(targetId).SK}`;
          const recDb = record(h.ports.db, events, () => round, {
            read: ['query', 'get', 'batchGet'],
            targetProjectKey: projectKeyId,
          });
          const recBlob = record(h.ports.blob, events, () => round, {
            read: ['list'],
            targetProjectKey: '',
          });
          const injector = new FaultInjector();
          for (const f of scenario.faults) injector.failNth(f.target, f.k);
          const deps = {
            ...h.deps,
            db: withFaults('db', recDb as Db, injector),
            blob: withFaults('blob', recBlob as Blob, injector),
          };

          let done = false;
          let finalRound = -1;
          let handled = 0;
          for (; round < 12 && !done; round += 1) {
            const res = await del(asAdmin({ path: { projectId: targetId } }), deps);
            if (res.statusCode === 200) {
              done = true;
              finalRound = round - 1;
              break;
            }
            const invocations = h.ports.invoker.invocations;
            if (res.statusCode === 202 && invocations.length > handled) {
              const event = invocations[invocations.length - 1];
              handled = invocations.length;
              if (event === undefined) throw new Error('unreachable');
              const opts = {
                maxProjectDeletionSeconds: MAX,
                remainingMs: () =>
                  scenario.expireFirstWorker && round === 0 ? 30_000 : MAX * 1000,
                sleep: () => Promise.resolve(),
                random: () => 0.5,
              };
              const runs = scenario.duplicateWorker
                ? [runProjectDeletion(deps, event, opts), runProjectDeletion(deps, event, opts)]
                : [runProjectDeletion(deps, event, opts)];
              const outcomes = await Promise.all(runs);
              if (outcomes.some((o) => o.outcome === 'DELETED')) finalRound = round;
            } else {
              // A fault stopped the request, or a worker left the record DELETING: let it go stale.
              h.ports.clock.advanceSeconds(3 * MAX + 1);
            }

            // Intermediate invariants, read from the unwrapped db.
            const stored = await h.ports.db.get(projectDeletionRecordKey({ projectId: targetId }));
            if (stored !== null) {
              const last = h.ports.invoker.invocations.at(-1);
              // No superseded attempt wrote the record.
              expect(stored['workerAttemptId']).toBe(last?.attemptId);
              if (stored['status'] === 'FAILED') {
                expect(stored['failure']).toEqual({
                  code: 'PROJECT_DELETION_FAILED',
                  retryable: ERROR_CODE_TABLE.PROJECT_DELETION_FAILED.retryable,
                });
                const projectItem = await h.ports.db.get(projectKey(targetId));
                if (projectItem !== null) expect(projectItem['deleting']).toBe(true);
              }
              if (stored['status'] === 'DELETED') done = true;
            }
          }
          expect(done).toBe(true);

          // The record is valid and DELETED, with expiresAt = floor(finishedAt) + retention.
          const final = json(await getDeletion(asAdmin({ path: { projectId: targetId } }), h.deps));
          expect(final['status']).toBe('DELETED');
          expect(final['expiresAt']).toBe(
            projectDeletionExpiresAt(final['finishedAt'] as UtcTimestamp),
          );

          // Nothing of the target remains.
          expect(await h.ports.db.get(projectKey(targetId))).toBeNull();
          for (const table of ['projects', 'simulations'] as const) {
            expect(
              h.ports.db
                .items(table)
                .filter((i) => ownedByTarget(i) && i['PK'] !== `PROJECTDELETION#${targetId}`),
            ).toEqual([]);
            expect(
              h.ports.db.items(table).filter((i) => i['PK'] === `PROJECT#${targetId}`),
            ).toEqual([]);
          }
          expect(
            h.ports.blob.currentKeys().filter((k) => k.startsWith(`projects/${targetId}/`)),
          ).toEqual([]);

          // Noncurrent versions of the deleted objects still exist (no VersionId delete).
          for (const [key, ids] of before.targetVersions) {
            const after = h.ports.blob.versionsOf(key).map((v) => v.versionId);
            for (const id of ids) expect(after).toContain(id);
          }

          // Every other project is byte-identical.
          expect(otherItems('projects')).toEqual(before.projects);
          expect(otherItems('simulations')).toEqual(before.simulations);
          expect(otherObjects()).toEqual(before.objects);

          // Order inside each delete run: other items, then objects, then the Project item.
          let runRank = -1;
          for (const e of events) {
            if (e.kind === 'read') runRank = -1;
            else if (e.kind === 'delete') {
              expect(e.rank).toBeGreaterThanOrEqual(runRank);
              runRank = e.rank;
            }
          }

          // Counts equal the distinct keys the final attempt deleted (single worker only).
          if (!scenario.duplicateWorker && finalRound >= 0) {
            const items = new Set<string>();
            const objects = new Set<string>();
            for (const e of events) {
              if (e.kind !== 'deleted' || e.round !== finalRound) continue;
              (e.what === 'item' ? items : objects).add(e.id);
            }
            expect(final['deletedItemCount']).toBe(items.size);
            expect(final['deletedObjectCount']).toBe(objects.size);
          }
        },
      ),
    );
  });

  it('Property 36: A DELETING record restarts only when stale, and concurrent restarts start one worker. Validates: Requirements 29.5, 29.23, 29.24', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          max: fc.integer({ min: 60, max: 3600 }),
          // Milliseconds from the stale threshold: below, exactly at, and above it.
          delta: fc.oneof(
            fc.constant(0),
            fc.constant(1),
            fc.constant(-1),
            fc.integer({ min: -3_600_000, max: 3_600_000 }),
          ),
          requests: fc.integer({ min: 1, max: 5 }),
          scheduler: fc.scheduler(),
        }),
        async ({ max, delta, requests, scheduler }) => {
          const h = harness();
          await seedProject(h, 'prj-01aa', T0);
          const startedAt = T0;
          const stored = {
            schemaVersion: '1.0.0' as const,
            projectId: 'prj-01aa',
            status: 'DELETING' as const,
            requestedBy: ADMIN_SUB,
            startedAt,
            correlationId: '99999999-9999-4999-8999-999999999999',
          };
          await h.ports.db.put(projectDeletionRecordToItem(stored, 'attempt-old'));
          const nowMs = Date.parse(startedAt) + 3 * max * 1000 + delta;
          h.ports.clock.set(new Date(nowMs));
          const stale = delta > 0;

          // Every db call waits for the scheduler, so requests interleave arbitrarily.
          const scheduled = new Proxy(h.ports.db, {
            get(target, prop, receiver) {
              const value: unknown = Reflect.get(target, prop, receiver);
              if (typeof value !== 'function') return value;
              return async (...args: unknown[]) => {
                await scheduler.schedule(Promise.resolve(), String(prop));
                return Reflect.apply(value, target, args) as unknown;
              };
            },
          }) as Db;

          const calls = Array.from({ length: requests }, (_, i) =>
            deleteProject(
              { db: scheduled, clock: h.ports.clock, ids: h.ports.ids, invoker: h.ports.invoker },
              {
                projectId: 'prj-01aa',
                sub: ADMIN_SUB,
                correlationId: `0000000${String(i)}-0000-4000-8000-000000000000`,
                maxProjectDeletionSeconds: max,
              },
            ),
          );
          const results = await scheduler.waitFor(Promise.all(calls));

          const after = await h.ports.db.get(projectDeletionRecordKey({ projectId: 'prj-01aa' }));
          if (after === null) throw new Error('record vanished');
          const afterRecord = fromItem('ProjectDeletionRecord', after);
          for (const r of results) {
            expect(r.status).toBe(202);
            expect(r.record).toEqual(afterRecord);
          }
          if (!stale) {
            expect(afterRecord).toEqual(stored);
            expect(after['workerAttemptId']).toBe('attempt-old');
            expect(h.ports.invoker.invocations).toHaveLength(0);
          } else {
            expect(h.ports.invoker.invocations).toHaveLength(1);
            const invocation = h.ports.invoker.invocations[0];
            expect(afterRecord.status).toBe('DELETING');
            expect(afterRecord.startedAt).toBe(new Date(nowMs).toISOString());
            expect(after['workerAttemptId']).toBe(invocation?.attemptId);
            expect(after['workerAttemptId']).not.toBe('attempt-old');
            expect(afterRecord.correlationId).toBe(invocation?.correlationId);
          }

          // A worker event of the superseded attempt exits with no write.
          if (stale) {
            const snapshot = {
              projects: h.ports.db.items('projects'),
              simulations: h.ports.db.items('simulations'),
            };
            const outcome = await runProjectDeletion(
              h.deps,
              {
                projectId: 'prj-01aa',
                correlationId: stored.correlationId,
                attemptId: 'attempt-old',
              },
              { maxProjectDeletionSeconds: max, remainingMs: () => max * 1000 },
            );
            expect(outcome.outcome).toBe('STALE_ATTEMPT');
            expect({
              projects: h.ports.db.items('projects'),
              simulations: h.ports.db.items('simulations'),
            }).toEqual(snapshot);
          }
        },
      ),
    );
  });
});
