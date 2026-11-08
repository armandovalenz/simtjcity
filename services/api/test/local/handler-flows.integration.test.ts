// Task 25.3: handler flows through the real route functions and the real AWS
// adapters, against DynamoDB Local and MinIO. Cognito, Step Functions, Lambda
// invoke and SSM have no emulator here and stay in-memory fakes.
// Environment-dependent: needs compose.yaml; never skipped.
import { scenarioInterventionsKey } from '@simtj/contracts';
import { ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FaultInjector, withFaults } from '../../src/adapters/memory/faults.js';
import { addMemberRoute, deleteMemberRoute } from '../../src/handlers/membership.js';
import { createProjectDeleteRoutes } from '../../src/handlers/project-delete-api.js';
import { runProjectDeletion } from '../../src/handlers/project-delete-worker.js';
import {
  createProjectRoute,
  getProjectRoute,
  listProjectsRoute,
} from '../../src/handlers/project.js';
import { createScenarioRoute, makeCreateVersionRoute } from '../../src/handlers/version.js';
import type { ApiResult, Deps } from '../../src/http/pipeline.js';
import { projectKey } from '../../src/store/items.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  idem,
  json,
} from '../support/harness.js';
import { createStack, PROJECT_ITEMS_INDEX, type LocalStack } from './tables.js';
import {
  createWorld,
  seedDemandPointer,
  seedReadyArea,
  type SeededNetwork,
  type World,
} from './world.js';

let stack: LocalStack;
let world: World;
beforeAll(async () => {
  stack = await createStack();
  world = createWorld(stack);
  for (const [sub, email] of [
    [USER_A_SUB, 'ana.fixture@example.test'],
    [USER_B_SUB, 'beto.fixture@example.test'],
  ] as const) {
    world.cognito.addUser({ username: sub, userSub: sub, email, name: email });
    world.cognito.setGroups(sub, ['simtj-scenario-admin']);
  }
});
afterAll(async () => {
  await stack.destroy();
});

let counter = 0;
const nextIdem = () => idem(`idem-${String(++counter).padStart(16, '0')}`);
const runnerAs = (sub: string, rest: Parameters<typeof asRole>[2] = {}) =>
  asRole('simtj-scenario-admin', sub, rest);

async function createProject(name: string): Promise<string> {
  const res = await createProjectRoute(
    asAdmin({ body: { name }, headers: nextIdem() }),
    world.deps,
  );
  expect(res.statusCode).toBe(201);
  return String(json(res)['projectId']);
}

async function addMember(projectId: string, userSub: string): Promise<void> {
  const res = await addMemberRoute(
    asAdmin({ path: { projectId }, body: { userSub }, headers: nextIdem() }),
    world.deps,
  );
  expect(res.statusCode).toBe(201);
}

const DEMAND = 'demand-01local';
const ZONES = 'zones-01local';

async function projectWithArea(
  name: string,
  member: string,
  areaId: string,
): Promise<{ projectId: string; network: SeededNetwork }> {
  const projectId = await createProject(name);
  await addMember(projectId, member);
  const network = await seedReadyArea(world, { projectId, areaId });
  await seedDemandPointer(world, network, DEMAND, ZONES);
  return { projectId, network };
}

const newScenario = (
  deps: Deps,
  sub: string,
  projectId: string,
  areaId: string,
  name: string,
): Promise<ApiResult> =>
  createScenarioRoute(
    runnerAs(sub, {
      path: { projectId },
      body: { name, areaId, demandRevisionId: DEMAND },
      headers: nextIdem(),
    }),
    deps,
  );

// BLOCKER (labeled): `enginePatchSetValidator` fails closed with INTERNAL_ERROR because
// `@simtj/scenario-engine` does not export `buildNetworkContext` / `validatePatchSet` yet
// (2d-editor spec). These flows test persistence, not patch set validation, so the route
// is built with a validator that reports no issues. Mechanical validation is NOT exercised.
const createVersionRoute = makeCreateVersionRoute(() => []);

const patchSet = (net: SeededNetwork, edgeId: string) => ({
  schemaVersion: '1.0.0',
  baseNetworkRevisionId: net.networkRevisionId,
  operations: [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId }],
});

const saveVersion = (
  deps: Deps,
  sub: string,
  projectId: string,
  scenarioId: string,
  net: SeededNetwork,
  parent: string,
  head: string,
): Promise<ApiResult> =>
  createVersionRoute(
    runnerAs(sub, {
      path: { projectId, scenarioId },
      body: {
        parentVersionId: parent,
        expectedHeadVersionId: head,
        demandRevisionId: DEMAND,
        patchSet: patchSet(net, net.edgeIds[0] ?? 'missing'),
      },
      headers: nextIdem(),
    }),
    deps,
  );

/** Every item of a project (both ProjectItemsIndex partitions) and every current object. */
async function snapshot(projectId: string): Promise<string> {
  const items: string[] = [];
  for (const table of ['projects', 'simulations'] as const) {
    let startKey: { PK: string; SK: string } | undefined;
    do {
      const page = await stack.db.query({
        table,
        index: PROJECT_ITEMS_INDEX,
        pk: `PROJECTITEMS#${projectId}`,
        forward: true,
        limit: 100,
        ...(startKey === undefined ? {} : { startKey }),
      });
      for (const key of page.items) {
        const item = await stack.db.get(
          { PK: String(key['PK']), SK: String(key['SK']) },
          { consistent: true, table },
        );
        items.push(`${table}|${JSON.stringify(item)}`);
      }
      startKey = page.lastKey;
    } while (startKey !== undefined);
  }
  const objects: string[] = [];
  let after: string | undefined;
  do {
    const page = await stack.blob.list(`projects/${projectId}/`, after);
    for (const o of page.objects) {
      const head = await stack.blob.head(o.key);
      objects.push(`${o.key}=${String(head?.etag)}`);
    }
    after = page.next;
  } while (after !== undefined);
  return JSON.stringify({ items: items.sort(), objects: objects.sort() });
}

describe('project, membership, area, scenario and versions on the emulators', () => {
  let projectId: string;
  let network: SeededNetwork;
  let scenarioId: string;

  it('Admin creates a project and adds a member; the member holds a membership item', async () => {
    ({ projectId, network } = await projectWithArea('Flow project', USER_A_SUB, 'area-01local'));
    const res = await getProjectRoute(runnerAs(USER_A_SUB, { path: { projectId } }), world.deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ projectId, name: 'Flow project', createdBy: ADMIN_SUB });
    const stored = await stack.db.get(projectKey(projectId), { consistent: true });
    expect(stored?.['ProjectItemsPK']).toBe(`PROJECTITEMS#${projectId}`);
  });

  it('the member creates a scenario and two versions on the READY reference area (11.1, 4.6)', async () => {
    const res = await newScenario(world.deps, USER_A_SUB, projectId, network.areaId, 'Baseline');
    expect(res.statusCode).toBe(201);
    const body = json(res) as {
      scenario: Record<string, unknown>;
      version: Record<string, unknown>;
    };
    scenarioId = String(body.scenario['scenarioId']);
    expect(body.scenario['networkRevisionId']).toBe(network.networkRevisionId);
    expect(body.version).toMatchObject({ versionId: 'v000001', parentVersionId: null });
    const v2 = await saveVersion(
      world.deps,
      USER_A_SUB,
      projectId,
      scenarioId,
      network,
      'v000001',
      'v000001',
    );
    expect(v2.statusCode, v2.body).toBe(201);
    expect(json(v2)).toMatchObject({
      versionId: 'v000002',
      parentVersionId: 'v000001',
      networkRevisionId: network.networkRevisionId,
      operationCount: 1,
    });
    const stored = await stack.blob.get(
      scenarioInterventionsKey({ projectId, scenarioId, scenarioVersionId: 'v000002' }),
    );
    expect(stored).not.toBeNull();
  });

  it('two scenarios share one source.osm.xml and write no network artifact (3.4)', async () => {
    const networkObjects = async () => {
      const out: string[] = [];
      let after: string | undefined;
      do {
        const page = await stack.blob.list(
          `projects/${projectId}/areas/${network.areaId}/revisions/${network.networkRevisionId}/`,
          after,
        );
        out.push(...page.objects.map((o) => o.key));
        after = page.next;
      } while (after !== undefined);
      return out.sort();
    };
    const before = await networkObjects();
    const res = await newScenario(world.deps, USER_A_SUB, projectId, network.areaId, 'Second');
    expect(res.statusCode).toBe(201);
    const after = await networkObjects();
    expect(after).toEqual(before);
    expect(after.filter((k) => k.endsWith('/source.osm.xml'))).toHaveLength(1);
  });

  it('a stale head leaves items and objects unchanged (5.3)', async () => {
    const before = await snapshot(projectId);
    const res = await saveVersion(
      world.deps,
      USER_A_SUB,
      projectId,
      scenarioId,
      network,
      'v000001',
      'v000001', // the head is v000002 now
    );
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('VERSION_CONFLICT');
    expect(await snapshot(projectId)).toBe(before);
  });

  it('a DynamoDB fault after the S3 write leaves the object and no item (13.4)', async () => {
    const faults = new FaultInjector();
    const faulty: Deps = { ...world.deps, db: withFaults('db', stack.db, faults) };
    faults.failNth('db.transact', 1);
    const res = await saveVersion(
      faulty,
      USER_A_SUB,
      projectId,
      scenarioId,
      network,
      'v000002',
      'v000002',
    );
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    const key = scenarioInterventionsKey({ projectId, scenarioId, scenarioVersionId: 'v000003' });
    expect(await stack.blob.head(key)).not.toBeNull();
    expect(
      await stack.db.get(
        { PK: `SCENARIO#${scenarioId}`, SK: 'VERSION#v000003' },
        { consistent: true },
      ),
    ).toBeNull();
    const scenario = await stack.db.get(
      { PK: `PROJECT#${projectId}`, SK: `SCENARIO#${scenarioId}` },
      { consistent: true },
    );
    expect(scenario?.['headVersionId']).toBe('v000002');
  });
});

describe('visibility and removal', () => {
  it('members A and B see only their own projects (8.7)', async () => {
    const a = await createProject('Only A');
    const b = await createProject('Only B');
    await addMember(a, USER_A_SUB);
    await addMember(b, USER_B_SUB);
    const ids = async (sub: string) => {
      const res = await listProjectsRoute(runnerAs(sub, { query: { limit: '50' } }), world.deps);
      expect(res.statusCode).toBe(200);
      return (json(res)['items'] as { projectId: string }[]).map((p) => p.projectId);
    };
    const forA = await ids(USER_A_SUB);
    const forB = await ids(USER_B_SUB);
    expect(forA).toContain(a);
    expect(forA).not.toContain(b);
    expect(forB).toContain(b);
    expect(forB).not.toContain(a);
  });

  it('a removed member gets 404 now and after the clock advances 60 s (6.18, 22.12)', async () => {
    const projectId = await createProject('Removal');
    await addMember(projectId, USER_B_SUB);
    const get = () => getProjectRoute(runnerAs(USER_B_SUB, { path: { projectId } }), world.deps);
    expect((await get()).statusCode).toBe(200);
    const removed = await deleteMemberRoute(
      asAdmin({ path: { projectId, userSub: USER_B_SUB } }),
      world.deps,
    );
    expect(removed.statusCode).toBe(204);
    expect((await get()).statusCode).toBe(404);
    stack.clock.advanceSeconds(60);
    expect((await get()).statusCode).toBe(404);
  });
});

describe('project deletion', () => {
  it('empties projects/{projectId}/ and both ProjectItemsIndex partitions; another project stays byte-identical (29.15)', async () => {
    const doomed = await projectWithArea('To delete', USER_A_SUB, 'area-02local');
    const kept = await projectWithArea('To keep', USER_B_SUB, 'area-03local');
    for (const [{ projectId, network }, member] of [
      [doomed, USER_A_SUB],
      [kept, USER_B_SUB],
    ] as const) {
      const created = await newScenario(world.deps, member, projectId, network.areaId, 'S');
      expect(created.statusCode).toBe(201);
      // A run item on the Simulations_Table, as the simulation spec writes it.
      await stack.db.update(
        { PK: `RUN#run-${projectId.slice(4)}`, SK: 'META' },
        {
          table: 'simulations',
          set: { ProjectItemsPK: `PROJECTITEMS#${projectId}`, status: 'SUCCEEDED' },
        },
      );
    }
    const keptBefore = await snapshot(kept.projectId);
    expect(await snapshot(doomed.projectId)).not.toBe(JSON.stringify({ items: [], objects: [] }));

    const routes = createProjectDeleteRoutes(() => Promise.resolve(900));
    const start = routes['DELETE /projects/{projectId}'];
    const accepted = await start(asAdmin({ path: { projectId: doomed.projectId } }), world.deps);
    expect(accepted.statusCode).toBe(202);
    const event = world.invoker.invocations.at(-1);
    expect(event?.projectId).toBe(doomed.projectId);
    if (event === undefined) throw new Error('worker not invoked');
    const result = await runProjectDeletion(world.deps, event, {
      maxProjectDeletionSeconds: 900,
      remainingMs: () => 900_000,
      sleep: () => Promise.resolve(),
      random: () => 0.5,
    });
    expect(result.outcome).toBe('DELETED');

    // Current objects are gone, both index partitions are empty, noncurrent versions remain.
    expect((await stack.blob.list(`projects/${doomed.projectId}/`)).objects).toEqual([]);
    for (const table of ['projects', 'simulations'] as const) {
      const page = await stack.db.query({
        table,
        index: PROJECT_ITEMS_INDEX,
        pk: `PROJECTITEMS#${doomed.projectId}`,
        forward: true,
        limit: 10,
      });
      expect(page.items).toEqual([]);
    }
    expect(await stack.db.get(projectKey(doomed.projectId), { consistent: true })).toBeNull();
    const versions = await stack.raw.s3.send(
      new ListObjectVersionsCommand({
        Bucket: stack.names.bucket,
        Prefix: `projects/${doomed.projectId}/`,
      }),
    );
    expect((versions.Versions ?? []).length).toBeGreaterThan(0);
    expect((versions.DeleteMarkers ?? []).length).toBeGreaterThan(0);

    expect(await snapshot(kept.projectId)).toBe(keptBefore);
  });
});
