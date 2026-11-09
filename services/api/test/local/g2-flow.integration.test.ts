// Task 25.4: the G2 flow. POST a Zona Rio box through the `area` handler, run the REAL
// Network_Preparer (netconvert included) against DynamoDB Local and MinIO, poll the study
// area to READY, verify the manifest checksums, then create a scenario and reload.
//
// Environment-dependent: needs compose.yaml and the uv environment with SUMO's netconvert.
// Deviations, stated plainly:
//   * the job starts as a local subprocess, not a Step Functions/Fargate task;
//   * the preparer runs with FIXTURE_SETTINGS (human-approved fixture-only tolerance, risk R-01):
//     with the default settings the real Zona Rio network fails TOPOLOGY_INVALID/UNREACHABLE_REGION;
//   * SSM has no emulator, so the Limits_Parameter reads use a stand-in (preparer defaults);
//   * the demand revision is a seeded pointer item (no demand build runs here);
//   * the preparer reads the committed fixtures/zona-rio source, as in production.
import { networkManifestKey, sha256Hex } from '@simtj/contracts';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAreaRoute, getAreaRoute } from '../../src/handlers/area.js';
import { getNetworkArtifactRoute } from '../../src/handlers/artifact-access.js';
import { addMemberRoute } from '../../src/handlers/membership.js';
import { createProjectRoute } from '../../src/handlers/project.js';
import {
  createScenarioRoute,
  getScenarioRoute,
  getVersionRoute,
} from '../../src/handlers/version.js';
import { JobStartFailed, type Jobs } from '../../src/ports/services.js';
import type { JobInput } from '../../src/ports/types.js';
import { USER_A_SUB, asAdmin, asRole, idem, json } from '../support/harness.js';
import { createStack, type LocalStack } from './tables.js';
import { FIXTURE_DIR, REPO_ROOT, createWorld, seedDemandPointer, type World } from './world.js';

interface PrepRun {
  readonly exit: Promise<{ code: number | null; output: string }>;
}

/** Test `Jobs` adapter: runs the preparer as a subprocess with the Fargate job variables. */
class SubprocessJobs implements Jobs {
  readonly runs: PrepRun[] = [];
  constructor(private readonly stack: LocalStack) {}
  start(machine: 'networkPrep' | 'demandBuild', name: string, input: JobInput): Promise<void> {
    if (machine !== 'networkPrep') return Promise.reject(new JobStartFailed('unsupported'));
    const child = spawn('uv', ['run', 'python', 'services/api/test/local/run_prepare_network.py'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        ...this.stack.processEnv,
        PROJECT_ID: input['projectId'] ?? '',
        CORRELATION_ID: input['correlationId'] ?? '',
        JOB_ID: input['jobId'] ?? name,
        INPUT_KEY: input['inputKey'] ?? '',
        SIMTJ_FIXTURE_DIR: FIXTURE_DIR,
      },
    });
    let output = '';
    child.stdout.on('data', (d: Buffer) => {
      output += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      output += d.toString();
    });
    this.runs.push({
      exit: new Promise((resolve) => {
        child.on('close', (code) => {
          resolve({ code, output });
        });
      }),
    });
    return Promise.resolve();
  }
}

let stack: LocalStack;
let world: World;
let jobs: SubprocessJobs;
beforeAll(async () => {
  stack = await createStack();
  jobs = new SubprocessJobs(stack);
  world = createWorld(stack, { jobs });
  world.cognito.addUser({
    username: USER_A_SUB,
    userSub: USER_A_SUB,
    email: 'ana.fixture@example.test',
    name: 'Ana Fixture',
  });
  world.cognito.setGroups(USER_A_SUB, ['simtj-scenario-admin']);
});
afterAll(async () => {
  await stack.destroy();
});

let counter = 0;
const nextIdem = () => idem(`idem-g2-${String(++counter).padStart(12, '0')}`);
const member = (rest: Parameters<typeof asRole>[2]) =>
  asRole('simtj-scenario-admin', USER_A_SUB, rest);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('G2: Zona Rio study area saved and reloaded with one network revision', () => {
  it('prepares the area with the real preparer, verifies the manifest, creates a scenario and reloads', async () => {
    const created = await createProjectRoute(
      asAdmin({ body: { name: 'G2 flow' }, headers: nextIdem() }),
      world.deps,
    );
    const projectId = String(json(created)['projectId']);
    const added = await addMemberRoute(
      asAdmin({ path: { projectId }, body: { userSub: USER_A_SUB }, headers: nextIdem() }),
      world.deps,
    );
    expect(added.statusCode).toBe(201);

    // A Zona Rio box: the committed Fixture_Boundary (about 1.5 km2, under the 4 km2 cap).
    const boundary = JSON.parse(readFileSync(`${FIXTURE_DIR}/boundary.geojson`, 'utf8')) as unknown;
    const accepted = await createAreaRoute(
      member({ path: { projectId }, body: { name: 'Zona Rio', boundary }, headers: nextIdem() }),
      world.deps,
    );
    expect(accepted.statusCode, accepted.body).toBe(202);
    const pending = json(accepted);
    expect(pending['status']).toBe('PENDING');
    const areaId = String(pending['areaId']);

    // The preparer was started as a subprocess; wait for it, then poll the handler.
    expect(jobs.runs).toHaveLength(1);
    const run = jobs.runs[0];
    if (run === undefined) throw new Error('preparer not started');
    const { code, output } = await run.exit;
    const afterRun = json(await getAreaRoute(member({ path: { projectId, areaId } }), world.deps));
    expect(code, `${JSON.stringify(afterRun['failure'])}\n${output.slice(-1000)}`).toBe(0);
    let area: Record<string, unknown> = pending;
    for (let attempt = 0; attempt < 30 && area['status'] !== 'READY'; attempt += 1) {
      const res = await getAreaRoute(member({ path: { projectId, areaId } }), world.deps);
      expect(res.statusCode).toBe(200);
      area = json(res);
      if (area['status'] === 'FAILED') break;
      if (area['status'] !== 'READY') await sleep(500);
    }
    expect(area['status'], JSON.stringify(area['failure'])).toBe('READY');
    const networkRevisionId = String(area['networkRevisionId']);
    expect(networkRevisionId).toMatch(/^net-/);

    // Manifest through the artifact route, then recompute every artifact checksum (10.7).
    const route = await getNetworkArtifactRoute(
      member({ path: { projectId, areaId, networkRevisionId, role: 'manifest' } }),
      world.deps,
    );
    expect(route.statusCode).toBe(200);
    const url = String(json(route)['url']);
    expect(new URL(url).host).toBe(new URL(stack.endpoints.s3).host); // local MinIO only
    const manifestKey = networkManifestKey({ projectId, areaId, networkRevisionId });
    const fetched = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const stored = await stack.blob.get(manifestKey);
    expect(Buffer.from(fetched).equals(Buffer.from(stored?.bytes ?? []))).toBe(true);
    const manifest = JSON.parse(Buffer.from(fetched).toString('utf8')) as {
      networkRevisionId: string;
      artifacts: { role: string; s3Key: string; checksum: string; bytes: number }[];
    };
    expect(manifest.networkRevisionId).toBe(networkRevisionId);
    expect(manifest.artifacts.length).toBeGreaterThanOrEqual(8);
    for (const artifact of manifest.artifacts) {
      expect(
        artifact.s3Key.startsWith(
          `projects/${projectId}/areas/${areaId}/revisions/${networkRevisionId}/`,
        ),
      ).toBe(true);
      const object = await stack.blob.get(artifact.s3Key);
      expect(object, artifact.role).not.toBeNull();
      expect(`sha256:${sha256Hex(object?.bytes ?? new Uint8Array())}`, artifact.role).toBe(
        artifact.checksum,
      );
      expect(object?.bytes.length, artifact.role).toBe(artifact.bytes);
    }

    // Scenario on the prepared area, then reload everything.
    await seedDemandPointer(
      world,
      { projectId, areaId, networkRevisionId },
      'demand-01g2',
      'zones-01g2',
    );
    const made = await createScenarioRoute(
      member({
        path: { projectId },
        body: { name: 'G2 baseline', areaId, demandRevisionId: 'demand-01g2' },
        headers: nextIdem(),
      }),
      world.deps,
    );
    expect(made.statusCode, made.body).toBe(201);
    const scenarioId = String((json(made)['scenario'] as Record<string, unknown>)['scenarioId']);

    const reloadedArea = json(
      await getAreaRoute(member({ path: { projectId, areaId } }), world.deps),
    );
    const reloadedScenario = json(
      await getScenarioRoute(member({ path: { projectId, scenarioId } }), world.deps),
    );
    const reloadedVersion = json(
      await getVersionRoute(
        member({ path: { projectId, scenarioId, versionId: 'v000001' } }),
        world.deps,
      ),
    );
    expect(reloadedArea['networkRevisionId']).toBe(networkRevisionId);
    expect(manifest.networkRevisionId).toBe(networkRevisionId);
    expect(reloadedScenario['networkRevisionId']).toBe(networkRevisionId);
    expect(reloadedVersion['networkRevisionId']).toBe(networkRevisionId);
    expect(reloadedVersion['versionId']).toBe('v000001');
  });
});
