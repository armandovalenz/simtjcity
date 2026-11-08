// Task 23.4. Property 11: Repeated and concurrent creations with one key create
// exactly one resource. Validates: Requirements 12.6, 12.3, 12.4, 23.9, 26.25.
// Drives the real Http_Pipeline (gate, handler, conditional stores) on the
// in-memory ports. A deterministic scheduler pauses every Db and Blob call so
// the generated picks interleave concurrent requests; a FaultInjector fails
// generated Db calls; the clock advances between waves so locks expire.
// The tests cover POST /projects, POST …/areas and POST …/scenarios.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { zoneSetPointerToItem } from '../src/store/items.js';
import { FaultInjector, withFaults } from '../src/adapters/memory/index.js';
import { createAreaRoute } from '../src/handlers/area.js';
import { createProjectRoute } from '../src/handlers/project.js';
import { createScenarioRoute } from '../src/handlers/version.js';
import type { ApiEvent, ApiResult, Deps } from '../src/http/pipeline.js';
import { DEMAND, PROJECT, T0, buildWorld } from './support/approval-world.js';
import { asAdmin, harness, json, seedProject, type Harness } from './support/harness.js';

const KEY = 'idem-property-11-key';
const ZONES = 'zones-01aaaa';
const BOX = {
  type: 'Polygon',
  coordinates: [
    [
      [-117.02, 32.522],
      [-117.015, 32.522],
      [-117.015, 32.527],
      [-117.02, 32.527],
      [-117.02, 32.522],
    ],
  ],
};

/** Pauses each wrapped call until the runner picks it, so requests interleave. */
class Scheduler {
  readonly waiting: (() => void)[] = [];
  pause(): Promise<void> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
    });
  }
  gate<T extends object>(port: T): T {
    return new Proxy(port, {
      get: (target, prop) => {
        const value: unknown = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        return async (...args: unknown[]) => {
          await this.pause();
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  }
}

async function runWave(
  scheduler: Scheduler,
  tasks: readonly (() => Promise<ApiResult>)[],
  picks: readonly number[],
): Promise<ApiResult[]> {
  const results: (ApiResult | undefined)[] = [];
  const completion: ApiResult[] = [];
  const running = tasks.map((task, i) =>
    task().then((r) => {
      results[i] = r;
      completion.push(r);
    }),
  );
  let pick = 0;
  for (let guard = 0; completion.length < tasks.length; guard += 1) {
    if (guard > 100_000) throw new Error('scheduler did not converge');
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    const n = scheduler.waiting.length;
    if (n > 0) {
      const index = (picks[pick++ % picks.length] ?? 0) % n;
      const [release] = scheduler.waiting.splice(index, 1);
      release?.();
    }
  }
  await Promise.all(running);
  return completion;
}

interface Subject {
  readonly name: string;
  setup(h: Harness): Promise<void>;
  call(event: ApiEvent, deps: Deps): Promise<ApiResult>;
  request(variant: number): { path: Record<string, string>; body: unknown };
  /** Resource names present in the store (items), one per created resource. */
  resources(h: Harness): string[];
  /** Objects created by the resources. */
  objects(h: Harness): number;
}

const projectItems = (h: Harness, skPrefix: string) =>
  h.ports.db
    .items()
    .filter((i) => i['PK'] === `PROJECT#${PROJECT}` && String(i['SK']).startsWith(skPrefix));

const SUBJECTS: readonly Subject[] = [
  {
    name: 'POST /projects',
    setup: () => Promise.resolve(),
    call: (event, deps) => createProjectRoute(event, deps),
    request: (v) => ({ path: {}, body: { name: `Project ${String(v)}` } }),
    resources: (h) =>
      h.ports.db
        .items()
        .filter((i) => String(i['PK']).startsWith('PROJECT#') && i['SK'] === 'META')
        .map((i) => String(i['name'])),
    objects: () => 0,
  },
  {
    name: 'POST /projects/{projectId}/areas',
    setup: (h) => seedProject(h, PROJECT, T0),
    call: (event, deps) => createAreaRoute(event, deps),
    request: (v) => ({
      path: { projectId: PROJECT },
      body: { name: `Area ${String(v)}`, boundary: BOX },
    }),
    resources: (h) => projectItems(h, 'AREA#').map((i) => String(i['name'])),
    objects: (h) =>
      h.ports.blob.currentKeys().filter((k) => k.endsWith('/boundary.geojson')).length,
  },
  {
    name: 'POST /projects/{projectId}/scenarios',
    setup: async (h) => {
      await buildWorld(h, { sourceOps: [], candidates: [[]] });
      await h.ports.db.put({
        PK: `PROJECT#${PROJECT}`,
        SK: `DEMAND#${DEMAND}`,
        demandRevisionId: DEMAND,
        networkRevisionId: 'net-01aaaa',
        zoneSetRevisionId: ZONES,
        status: 'READY',
      });
      await h.ports.db.put(
        zoneSetPointerToItem({
          schemaVersion: '1.0.0',
          projectId: PROJECT,
          areaId: 'area-01aaaa',
          zoneSetRevisionId: ZONES,
          parentZoneSetRevisionId: null,
          networkRevisionId: 'net-01aaaa',
          manifestS3Key: `projects/${PROJECT}/areas/area-01aaaa/zone-sets/${ZONES}/manifest.json`,
          manifestChecksum: `sha256:${'0'.repeat(64)}`,
          status: 'READY',
          createdBy: '11111111-1111-4111-8111-111111111111',
          createdAt: T0,
        }),
      );
    },
    call: (event, deps) => createScenarioRoute(event, deps),
    request: (v) => ({
      path: { projectId: PROJECT },
      body: { name: `Scenario ${String(v)}`, areaId: 'area-01aaaa', demandRevisionId: DEMAND },
    }),
    // The world seeds one scenario (name `S1`); it is not a creation of the key.
    resources: (h) =>
      projectItems(h, 'SCENARIO#')
        .map((i) => String(i['name']))
        .filter((n) => n !== 'S1'),
    objects: (h) =>
      h.ports.blob.currentKeys().filter((k) => k.endsWith('/interventions.json')).length - 1,
  },
];

const scenarioArb = fc.record({
  requests: fc.array(
    fc.record({ variant: fc.constantFrom(0, 0, 0, 1), wave: fc.integer({ min: 0, max: 2 }) }),
    { minLength: 2, maxLength: 6 },
  ),
  advances: fc.array(fc.constantFrom(0, 10, 61, 120), { minLength: 3, maxLength: 3 }),
  faults: fc.array(
    fc.record({ wave: fc.integer({ min: 0, max: 2 }), k: fc.integer({ min: 1, max: 40 }) }),
    {
      maxLength: 3,
    },
  ),
  picks: fc.array(fc.nat(1000), { minLength: 1, maxLength: 64 }),
});

const isSuccess = (r: ApiResult): boolean => r.statusCode >= 200 && r.statusCode < 300;

describe('Property 11: repeated and concurrent creations with one key create exactly one resource', () => {
  for (const subject of SUBJECTS) {
    it(`Property 11 ${subject.name} Validates: Requirements 12.6, 12.3, 12.4, 23.9, 26.25`, async () => {
      // Coverage guard: the generated schedules must really reach these outcomes.
      const seen = { busy: 0, fault: 0 };
      await fc.assert(
        fc.asyncProperty(scenarioArb, async (s) => {
          const h = harness();
          await subject.setup(h);
          const scheduler = new Scheduler();
          const baselineResources = subject.resources(h).length;
          const baselineObjects = subject.objects(h);
          const send = (variant: number, deps: Deps) => {
            const { path, body } = subject.request(variant);
            return subject.call(asAdmin({ path, body, headers: { 'idempotency-key': KEY } }), deps);
          };

          const history: { variant: number; result: ApiResult }[] = [];
          for (let wave = 0; wave < 3; wave += 1) {
            const injector = new FaultInjector();
            for (const f of s.faults) if (f.wave === wave) injector.failNth('db', f.k);
            const deps: Deps = {
              ...h.deps,
              db: withFaults('db', scheduler.gate(h.ports.db), injector),
              blob: withFaults('blob', scheduler.gate(h.ports.blob), injector),
            };
            const variants = s.requests.filter((r) => r.wave === wave).map((r) => r.variant);
            if (variants.length > 0) {
              // Completion order is preserved by runWave; map results back by body.
              const tasks = variants.map((v) => async () => {
                const result = await send(v, deps);
                history.push({ variant: v, result });
                return result;
              });
              await runWave(scheduler, tasks, s.picks);
            }
            h.ports.clock.advanceSeconds(s.advances[wave] ?? 0);
            // Never more than one resource, at every point of the schedule.
            expect(subject.resources(h).length - baselineResources).toBeLessThanOrEqual(1);
            expect(subject.objects(h) - baselineObjects).toBeLessThanOrEqual(1);
          }

          // Convergence: locks expire, no faults. Each distinct body tries once.
          h.ports.clock.advanceSeconds(61);
          const distinct = [...new Set(s.requests.map((r) => r.variant))];
          for (const v of distinct) {
            history.push({ variant: v, result: await send(v, h.deps) });
          }

          const successes = history.filter((x) => isSuccess(x.result));
          expect(successes.length).toBeGreaterThan(0);
          const winner = successes[0] as (typeof successes)[number];
          // Every completed same-body response deep-equals the first completed one.
          for (const x of successes) {
            expect(x.variant).toBe(winner.variant);
            expect(x.result.statusCode).toBe(winner.result.statusCode);
            expect(json(x.result)).toEqual(json(winner.result));
          }
          // Every different-body request gets IDEMPOTENCY_CONFLICT, or a fault.
          for (const x of history.filter((y) => y.variant !== winner.variant)) {
            const body = json(x.result);
            expect(['IDEMPOTENCY_CONFLICT', 'INTERNAL_ERROR']).toContain(body['code']);
          }
          for (const x of history) {
            const code = json(x.result)['code'];
            if (code === 'SERVICE_UNAVAILABLE') seen.busy += 1;
            if (code === 'INTERNAL_ERROR') seen.fault += 1;
          }
          // Overlap with an unexpired lock gives a retryable SERVICE_UNAVAILABLE.
          for (const x of history.filter((y) => !isSuccess(y.result))) {
            const body = json(x.result);
            if (body['code'] === 'SERVICE_UNAVAILABLE') expect(body['retryable']).toBe(true);
          }
          // The converged different-body request is a clean conflict.
          const finalOthers = history
            .slice(history.length - distinct.length)
            .filter((x) => x.variant !== winner.variant);
          for (const x of finalOthers) expect(json(x.result)['code']).toBe('IDEMPOTENCY_CONFLICT');

          // Exactly one resource: one item set, one object set, the winner's.
          const names = subject.resources(h);
          expect(names.length - baselineResources).toBe(1);
          expect(subject.objects(h) - baselineObjects).toBe(
            subject.name === 'POST /projects' ? 0 : 1,
          );
          const created = (json(winner.result)['scenario'] ?? json(winner.result)) as Record<
            string,
            unknown
          >;
          expect(names).toContain(created['name']);
        }),
      );
      expect(seen.busy).toBeGreaterThan(0);
      expect(seen.fault).toBeGreaterThan(0);
    });
  }

  it('counterexample: a takeover after the job started keeps the area PENDING (12.6)', async () => {
    const h = harness();
    await seedProject(h, PROJECT, T0);
    const send = (correlationId: string) =>
      createAreaRoute(
        asAdmin({
          path: { projectId: PROJECT },
          body: { name: 'Area 0', boundary: BOX },
          headers: { 'idempotency-key': KEY, 'x-correlation-id': correlationId },
        }),
        h.deps,
      );
    // Attempt 1 starts the job, then loses the completion write.
    const first = await send('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(first.statusCode).toBe(202);
    const created = json(first);
    const record = h.ports.db.items().find((i) => String(i['PK']).startsWith('IDEMP#'));
    expect(record).toBeDefined();
    const rest = { ...record };
    delete rest['status'];
    delete rest['body'];
    await h.ports.db.put({
      ...rest,
      state: 'RETRYABLE',
      reserved: {
        areaId: created['areaId'],
        networkRevisionId: String(created['boundaryS3Key']).split('/')[5],
      },
    });
    // The retry carries a new correlation ID, so the job input differs.
    const second = await send('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect(second.statusCode).toBe(202);
    expect(json(second)['status']).toBe('PENDING');
    expect(json(second)['areaId']).toBe(json(first)['areaId']);
  });

  it('a different body under an existing key is a conflict even after the first completed (12.4)', async () => {
    const h = harness();
    const ok = await createProjectRoute(
      asAdmin({ body: { name: 'A' }, headers: { 'idempotency-key': KEY } }),
      h.deps,
    );
    const other = await createProjectRoute(
      asAdmin({ body: { name: 'B' }, headers: { 'idempotency-key': KEY } }),
      h.deps,
    );
    expect(ok.statusCode).toBe(201);
    expect(other.statusCode).toBe(409);
    expect(json(other)['code']).toBe('IDEMPOTENCY_CONFLICT');
  });
});
