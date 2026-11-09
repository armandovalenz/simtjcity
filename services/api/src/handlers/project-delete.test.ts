import {
  ERROR_CODE_TABLE,
  RUN_STATUSES,
  TERMINAL_RUN_STATUSES,
  projectDeletionRecordKey,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { seedWorld } from '../../test/support/deletion-world.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  harness,
  json,
  type Harness,
} from '../../test/support/harness.js';
import { planDeletionRequest, isStaleDeletion } from '../domain/project-deletion.js';
import type { Db } from '../ports/db.js';
import { projectDeletionRecordToItem, projectKey } from '../store/items.js';
import { listProjectsRoute } from './project.js';
import { createProjectDeleteRoutes } from './project-delete-api.js';
import { runProjectDeletion } from './project-delete-worker.js';

const MAX = 900;
const P = 'prj-01aaaa';
const T0 = '2026-01-01T00:00:00.000Z';
const routes = createProjectDeleteRoutes(() => Promise.resolve(MAX));
const del = routes['DELETE /projects/{projectId}'];
const getDeletion = routes['GET /projects/{projectId}/deletion'];
const path = { projectId: P };

function record(status: 'DELETING' | 'DELETED' | 'FAILED', startedAt = T0) {
  return {
    schemaVersion: '1.0.0' as const,
    projectId: P,
    status,
    requestedBy: ADMIN_SUB,
    startedAt,
    correlationId: '99999999-9999-4999-8999-999999999999',
    ...(status === 'DELETING' ? {} : { finishedAt: '2026-01-01T00:10:00.000Z' }),
    ...(status === 'DELETED'
      ? {
          deletedObjectCount: 3,
          deletedItemCount: 5,
          expiresAt: Math.floor(Date.parse('2026-01-01T00:10:00.000Z') / 1000) + 2_592_000,
        }
      : {}),
    ...(status === 'FAILED'
      ? { failure: { code: 'PROJECT_DELETION_FAILED' as const, retryable: true } }
      : {}),
  };
}

async function putRecord(h: Harness, status: 'DELETING' | 'DELETED' | 'FAILED', startedAt = T0) {
  await h.ports.db.put(projectDeletionRecordToItem(record(status, startedAt), 'attempt-old'));
}

const snapshot = (h: Harness) => ({
  projects: h.ports.db.items('projects'),
  simulations: h.ports.db.items('simulations'),
  objects: h.ports.blob.currentKeys(),
});

describe('planDeletionRequest (29.1, 29.4 to 29.7, 29.9, 29.23)', () => {
  const nowMs = Date.parse(T0) + 10 * 60 * 1000;
  const staleNowMs = Date.parse(T0) + 3 * MAX * 1000 + 1;
  const fresh = (status: 'DELETING' | 'DELETED' | 'FAILED') =>
    projectDeletionRecordToItem(record(status), 'attempt-old');
  const projectItem = { PK: `PROJECT#${P}`, SK: 'META' };

  // [project present, record, stale, activeRuns] -> expected kind
  const table: [boolean, 'none' | 'DELETING' | 'DELETED' | 'FAILED', boolean, boolean, string][] = [
    [false, 'none', false, false, 'NOT_FOUND'],
    [false, 'none', false, true, 'NOT_FOUND'],
    [true, 'none', false, false, 'START'],
    [true, 'none', false, true, 'ACTIVE_RUNS'],
    [false, 'DELETING', false, false, 'IN_PROGRESS'],
    [true, 'DELETING', false, true, 'IN_PROGRESS'],
    [true, 'DELETING', false, false, 'IN_PROGRESS'],
    [false, 'DELETING', true, false, 'STALE_RESTART'],
    [true, 'DELETING', true, true, 'STALE_RESTART'],
    [true, 'DELETING', true, false, 'STALE_RESTART'],
    [true, 'DELETED', false, false, 'DONE'],
    [false, 'DELETED', false, true, 'DONE'],
    [true, 'DELETED', true, true, 'DONE'],
    [true, 'FAILED', false, false, 'RESTART'],
    [false, 'FAILED', false, false, 'RESTART'],
    [true, 'FAILED', false, true, 'ACTIVE_RUNS'],
    [false, 'FAILED', true, true, 'ACTIVE_RUNS'],
  ];
  it.each(table)(
    'project present %s, record %s, stale %s, active runs %s gives %s',
    (projectPresent, status, stale, activeRuns, expected) => {
      const plan = planDeletionRequest({
        project: projectPresent ? projectItem : null,
        record: status === 'none' ? null : fresh(status),
        activeRuns,
        nowMs: stale ? staleNowMs : nowMs,
        maxProjectDeletionSeconds: MAX,
      });
      expect(plan.kind).toBe(expected);
    },
  );

  it('a record exactly 3 x max old is not stale; one millisecond later it is', () => {
    const r = record('DELETING');
    expect(isStaleDeletion(r, Date.parse(T0) + 3 * MAX * 1000, MAX)).toBe(false);
    expect(isStaleDeletion(r, Date.parse(T0) + 3 * MAX * 1000 + 1, MAX)).toBe(true);
  });
});

describe('DELETE /projects/{projectId}', () => {
  it('starts a deletion: 202, record DELETING, project hidden, one worker invoked (29.1, 29.2, 29.10)', async () => {
    const h = harness();
    await seedWorld(h, P, T0);
    const res = await del(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(202);
    expect(json(res)).toMatchObject({
      projectId: P,
      status: 'DELETING',
      requestedBy: ADMIN_SUB,
      startedAt: T0,
    });
    expect(json(res)).not.toHaveProperty('workerAttemptId');
    const stored = await h.ports.db.get(projectKey(P), { consistent: true });
    expect(stored).toMatchObject({ deleting: true });
    expect(stored).not.toHaveProperty('GSI1PK');
    expect(stored).not.toHaveProperty('GSI1SK');
    expect(h.ports.invoker.invocations).toHaveLength(1);
    expect(h.ports.invoker.invocations[0]).toMatchObject({ projectId: P });

    // 29.10: gone from the Admin list, 404 elsewhere.
    const list = await listProjectsRoute(asAdmin({}), h.deps);
    expect(json(list)['items']).toEqual([]);
  });

  it.each(RUN_STATUSES.filter((s) => !(TERMINAL_RUN_STATUSES as readonly string[]).includes(s)))(
    'a run in %s gives 409 PROJECT_HAS_ACTIVE_RUNS and writes nothing (29.4)',
    async (status) => {
      const h = harness();
      await seedWorld(h, P, T0, { runs: ['SUCCEEDED', status] });
      const before = snapshot(h);
      const res = await del(asAdmin({ path }), h.deps);
      expect(res.statusCode).toBe(409);
      expect(json(res)['code']).toBe('PROJECT_HAS_ACTIVE_RUNS');
      expect(snapshot(h)).toEqual(before);
      expect(h.ports.invoker.invocations).toHaveLength(0);
    },
  );

  it('DELETED returns 200 with the stored record and writes nothing (29.6)', async () => {
    const h = harness();
    await putRecord(h, 'DELETED');
    const before = snapshot(h);
    const res = await del(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ status: 'DELETED', deletedObjectCount: 3 });
    expect(snapshot(h)).toEqual(before);
    expect(h.ports.invoker.invocations).toHaveLength(0);
  });

  it('a non-stale DELETING record returns 202 unchanged and starts no worker (29.5)', async () => {
    const h = harness();
    await seedWorld(h, P, T0);
    await putRecord(h, 'DELETING');
    h.ports.clock.advanceSeconds(60);
    const res = await del(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(202);
    expect(json(res)['startedAt']).toBe(T0);
    expect(h.ports.invoker.invocations).toHaveLength(0);
  });

  it('a FAILED record restarts to DELETING with a new attempt (29.7)', async () => {
    const h = harness();
    await seedWorld(h, P, T0);
    await putRecord(h, 'FAILED');
    h.ports.clock.advanceSeconds(60);
    const res = await del(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(202);
    const body = json(res);
    expect(body['status']).toBe('DELETING');
    expect(body).not.toHaveProperty('failure');
    expect(body).not.toHaveProperty('finishedAt');
    const stored = await h.ports.db.get(projectDeletionRecordKey({ projectId: P }));
    expect(stored?.['workerAttemptId']).toBe(h.ports.invoker.invocations[0]?.attemptId);
    expect(stored?.['workerAttemptId']).not.toBe('attempt-old');
  });

  it('a stale DELETING record restarts with startedAt = now (29.23)', async () => {
    const h = harness();
    await seedWorld(h, P, T0);
    await putRecord(h, 'DELETING');
    h.ports.clock.advanceSeconds(3 * MAX + 1);
    const res = await del(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(202);
    expect(json(res)['startedAt']).toBe(h.ports.clock.now().toISOString());
    expect(h.ports.invoker.invocations).toHaveLength(1);
  });

  it('neither item gives 404 NOT_FOUND (29.9)', async () => {
    const h = harness();
    const res = await del(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(404);
    expect(json(res)['code']).toBe('NOT_FOUND');
  });

  it('a member without project.delete gets 403 and a non-member 404, with no write (29.3)', async () => {
    const h = harness();
    await seedWorld(h, P, T0); // USER_A is a member
    const before = snapshot(h);
    const forbidden = await del(asRole('simtj-scenario-admin', USER_A_SUB, { path }), h.deps);
    expect(forbidden.statusCode).toBe(403);
    expect(json(forbidden)['code']).toBe('FORBIDDEN');
    const hidden = await del(asRole('simtj-scenario-admin', USER_B_SUB, { path }), h.deps);
    expect(hidden.statusCode).toBe(404);
    expect(snapshot(h)).toEqual(before);
  });

  it('an invoke failure sets FAILED / PROJECT_DELETION_FAILED and returns 503 (29.2)', async () => {
    const h = harness();
    await seedWorld(h, P, T0);
    const failing = {
      ...h.deps,
      invoker: {
        invokeDeletionWorker: () => Promise.reject(new Error('lambda down')),
      },
    };
    const res = await del(asAdmin({ path }), failing);
    expect(res.statusCode).toBe(503);
    expect(json(res)['code']).toBe('PROJECT_DELETION_FAILED');
    const stored = await h.ports.db.get(projectDeletionRecordKey({ projectId: P }));
    expect(stored).toMatchObject({
      status: 'FAILED',
      failure: { code: 'PROJECT_DELETION_FAILED', retryable: true },
    });
  });
});

describe('GET /projects/{projectId}/deletion (29.8, 29.9, 29.25)', () => {
  it.each(['DELETING', 'FAILED', 'DELETED'] as const)('returns the %s record', async (status) => {
    const h = harness();
    await putRecord(h, status);
    const res = await getDeletion(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ status });
    if (status === 'DELETED') {
      expect(json(res)).toMatchObject({ deletedObjectCount: 3, deletedItemCount: 5 });
    }
    if (status === 'FAILED') {
      expect(json(res)['failure']).toEqual({ code: 'PROJECT_DELETION_FAILED', retryable: true });
    }
  });

  it('a stale record is still reported as DELETING, unchanged', async () => {
    const h = harness();
    await putRecord(h, 'DELETING');
    h.ports.clock.advanceSeconds(10 * MAX);
    const before = snapshot(h);
    const res = await getDeletion(asAdmin({ path }), h.deps);
    expect(json(res)).toMatchObject({ status: 'DELETING', startedAt: T0 });
    expect(snapshot(h)).toEqual(before);
  });

  it('neither item gives 404', async () => {
    const h = harness();
    const res = await getDeletion(asAdmin({ path }), h.deps);
    expect(res.statusCode).toBe(404);
  });

  it('a member without project.delete gets 403', async () => {
    const h = harness();
    await seedWorld(h, P, T0);
    const res = await getDeletion(asRole('simtj-scenario-admin', USER_A_SUB, { path }), h.deps);
    expect(res.statusCode).toBe(403);
  });
});

describe('project-delete-worker (29.11 to 29.18)', () => {
  const options = (extra: Partial<Parameters<typeof runProjectDeletion>[2]> = {}) => ({
    maxProjectDeletionSeconds: MAX,
    remainingMs: () => MAX * 1000,
    sleep: () => Promise.resolve(),
    random: () => 0.5,
    ...extra,
  });
  async function started(h: Harness, world: Parameters<typeof seedWorld>[3] = {}) {
    await seedWorld(h, P, T0, world);
    await del(asAdmin({ path }), h.deps);
    const event = h.ports.invoker.invocations[0];
    if (event === undefined) throw new Error('worker not invoked');
    return event;
  }

  it('deletes items, current objects and the Project item, then marks DELETED with counts and expiresAt', async () => {
    const h = harness();
    const event = await started(h, { objects: 3, versions: 2, areas: 1, runs: ['SUCCEEDED'] });
    h.ports.clock.advanceSeconds(5);
    const result = await runProjectDeletion(h.deps, event, options());
    expect(result.outcome).toBe('DELETED');
    expect(h.ports.blob.currentKeys()).toEqual([]);
    expect(h.ports.blob.noncurrentVersionCount()).toBe(6); // earlier versions stay for the lifecycle rule
    expect(await h.ports.db.get(projectKey(P))).toBeNull();
    expect(h.ports.db.items('simulations')).toEqual([]);
    const stored = await h.ports.db.get(projectDeletionRecordKey({ projectId: P }));
    const finishedAt = h.ports.clock.now().toISOString();
    expect(stored).toMatchObject({
      status: 'DELETED',
      finishedAt,
      // project, membership, 1 area, 2 versions, 1 run
      deletedItemCount: 6,
      deletedObjectCount: 3,
      expiresAt: Math.floor(h.ports.clock.now().getTime() / 1000) + 2_592_000,
    });
    const res = await getDeletion(asAdmin({ path }), h.deps);
    expect(json(res)).toMatchObject({ status: 'DELETED', deletedItemCount: 6 });
  });

  it('batches: more than 25 items and more than 1,000 objects', async () => {
    const h = harness();
    const event = await started(h, { objects: 1, versions: 60 });
    // 1,010 extra current objects, written directly.
    for (let i = 0; i < 1010; i += 1) {
      await h.ports.blob.putImmutable(
        `projects/${P}/bulk/${String(i)}.json`,
        new Uint8Array([i % 256]),
        'application/json',
      );
    }
    const result = await runProjectDeletion(h.deps, event, options());
    expect(result.outcome).toBe('DELETED');
    expect(result.deletedObjectCount).toBe(1011);
    expect(h.ports.blob.currentKeys()).toEqual([]);
  });

  it('resubmits UnprocessedItems under backoff', async () => {
    const h = harness();
    const event = await started(h, { versions: 3 });
    let first = true;
    const sleeps: number[] = [];
    const flaky: Db = new Proxy(h.ports.db, {
      get(target, prop, receiver) {
        if (prop === 'batchDelete') {
          return async (table: 'projects' | 'simulations', keys: { PK: string; SK: string }[]) => {
            if (first && keys.length > 1) {
              first = false;
              const [head, ...rest] = keys;
              if (head === undefined) throw new Error('unreachable');
              await target.batchDelete(table, [head]);
              return { unprocessed: rest };
            }
            return target.batchDelete(table, keys);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    const result = await runProjectDeletion({ ...h.deps, db: flaky }, event, {
      ...options(),
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    expect(result.outcome).toBe('DELETED');
    expect(sleeps).toHaveLength(1);
    expect(
      h.ports.db.items('projects').filter((i) => !String(i['PK']).startsWith('PROJECTDELETION#')),
    ).toEqual([]);
  });

  it('a STALE_ATTEMPT event writes nothing', async () => {
    const h = harness();
    await started(h);
    const before = snapshot(h);
    const result = await runProjectDeletion(
      h.deps,
      {
        projectId: P,
        correlationId: '99999999-9999-4999-8999-999999999999',
        attemptId: 'superseded',
      },
      options(),
    );
    expect(result.outcome).toBe('STALE_ATTEMPT');
    expect(snapshot(h)).toEqual(before);
  });

  it('a past deadline writes FAILED / PROJECT_DELETION_FAILED (retryable) and deletes nothing', async () => {
    const h = harness();
    const event = await started(h);
    const before = snapshot(h);
    const result = await runProjectDeletion(h.deps, event, options({ remainingMs: () => 30_000 }));
    expect(result.outcome).toBe('FAILED');
    const stored = await h.ports.db.get(projectDeletionRecordKey({ projectId: P }));
    expect(stored).toMatchObject({
      status: 'FAILED',
      failure: { code: 'PROJECT_DELETION_FAILED', retryable: true },
    });
    expect(h.ports.blob.currentKeys()).toEqual(before.objects);
    // Project item kept deleting = true.
    expect(await h.ports.db.get(projectKey(P))).toMatchObject({ deleting: true });
  });

  it('a delete that keeps failing writes FAILED and keeps the Project item', async () => {
    const h = harness();
    const event = await started(h);
    h.ports.blob.failDeletesFor(h.ports.blob.currentKeys());
    const result = await runProjectDeletion(h.deps, event, options());
    expect(result.outcome).toBe('FAILED');
    expect(await h.ports.db.get(projectKey(P))).not.toBeNull();
    expect((await h.ports.db.get(projectDeletionRecordKey({ projectId: P })))?.['failure']).toEqual(
      {
        code: 'PROJECT_DELETION_FAILED',
        retryable: ERROR_CODE_TABLE.PROJECT_DELETION_FAILED.retryable,
      },
    );
  });

  it('an active run found at the start of the attempt gives FAILED / PROJECT_HAS_ACTIVE_RUNS', async () => {
    const h = harness();
    const event = await started(h);
    await h.ports.db.update(
      { PK: 'RUN#run-late', SK: 'META' },
      {
        set: { status: 'RUNNING', ProjectItemsPK: `PROJECTITEMS#${P}` },
        table: 'simulations',
      },
    );
    const result = await runProjectDeletion(h.deps, event, options());
    expect(result.outcome).toBe('FAILED');
    expect(await h.ports.db.get(projectDeletionRecordKey({ projectId: P }))).toMatchObject({
      status: 'FAILED',
      failure: { code: 'PROJECT_HAS_ACTIVE_RUNS', retryable: false },
    });
    expect(await h.ports.db.get(projectKey(P))).not.toBeNull();
  });

  it('never touches another project, and leaves its objects and items alone', async () => {
    const h = harness();
    const other = 'prj-01aaaab'; // string-prefix relation with the target
    await seedWorld(h, other, T0);
    const event = await started(h);
    const otherBefore = {
      keys: h.ports.blob.currentKeys().filter((k) => k.startsWith(`projects/${other}/`)),
      items: h.ports.db.items('projects').filter((i) => String(i['PK']).includes(other.slice(4))),
    };
    const result = await runProjectDeletion(h.deps, event, options());
    expect(result.outcome).toBe('DELETED');
    expect(h.ports.blob.currentKeys()).toEqual(otherBefore.keys);
    expect(
      h.ports.db.items('projects').filter((i) => String(i['PK']).includes(other.slice(4))),
    ).toEqual(otherBefore.items);
  });

  it('logs one line per pass without S3 keys', async () => {
    const h = harness();
    const event = await started(h);
    await runProjectDeletion(h.deps, event, options());
    const lines = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['message'] === 'deletion.pass');
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line).not.toHaveProperty('key');
      expect(JSON.stringify(line)).not.toContain('projects/');
    }
  });
});
