// `test/built-code-inventory.test.ts` — every ComponentFunction code path is
// produced by a build step the deploy workflow runs.
//
// A missing build output silently deployed an inline placeholder Lambda (Cognito
// sign-in failed with "placeholder: build the owning service before deploy"). This
// suite assembles the Lambda-owning stacks with `requireBuiltCode=true` while the
// filesystem reports every `services/**` path as missing, so every ComponentFunction
// names its code path in the synth error. Each path is then matched to a producer
// listed in `.github/workflows/deploy.yml` (inventory vs workflow).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { describe, expect, it, vi } from 'vitest';
import cdkJson from '../cdk.json' with { type: 'json' };
import { type ContextReader, loadConfig } from '../lib/config.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const statSync = ((path: unknown, ...rest: unknown[]) => {
    if (/[\\/]services[\\/]/.test(String(path)) || String(path).startsWith('../../services/')) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return (actual.statSync as (...a: unknown[]) => unknown)(path, ...rest);
  }) as typeof actual.statSync;
  return { ...actual, default: { ...actual, statSync }, statSync };
});

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      return key === 'environments' ? COMMITTED : top[key];
    },
  };
}

async function missingPaths(): Promise<string[]> {
  const { NetworkStack } = await import('../lib/stacks/network-stack.js');
  const { StorageStack } = await import('../lib/stacks/storage-stack.js');
  const { MetadataStack } = await import('../lib/stacks/metadata-stack.js');
  const { CostStack } = await import('../lib/stacks/cost-stack.js');
  const { AuthStack } = await import('../lib/stacks/auth-stack.js');
  const { ImagesStack } = await import('../lib/stacks/images-stack.js');
  const { AgentsStack } = await import('../lib/stacks/agents-stack.js');
  const { SimulationStack } = await import('../lib/stacks/simulation-stack.js');
  const { RealtimeStack } = await import('../lib/stacks/realtime-stack.js');
  const { ApiStack } = await import('../lib/stacks/api-stack.js');
  const top = { env: 'dev', region: 'us-west-2', requireBuiltCode: 'true' };
  const config = loadConfig(reader(top), process.env);
  const app = new App({ context: { environments: COMMITTED, ...top } });
  const p = (n: string): string => `${config.envPrefix}${n}`;
  const network = new NetworkStack(app, p('Network'), { config });
  const storage = new StorageStack(app, p('Storage'), { config });
  const metadata = new MetadataStack(app, p('Metadata'), { config });
  const cost = new CostStack(app, p('Cost'), { config });
  const auth = new AuthStack(app, p('Auth'), { config, crossRegionReferences: true });
  const images = new ImagesStack(app, p('Images'), { config });
  const agents = new AgentsStack(app, p('Agents'), {
    config,
    repositories: { planning: images.planningRepository, evaluation: images.evaluationRepository },
  });
  const simulation = new SimulationStack(app, p('Simulation'), {
    config,
    sumoRepository: images.sumoRepository,
    ownerSpec: 'simulation-lifecycle',
    vpc: network.vpc,
    taskSecurityGroup: network.taskSecurityGroup,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    limits: cost.limits,
    iotDataEndpoint: 'a1b2c3d4e5f6g7-ats.iot.us-west-2.amazonaws.com',
  });
  new RealtimeStack(app, p('Realtime'), {
    config,
    ownerSpec: 'realtime-mqtt',
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
  });
  new ApiStack(app, p('Api'), {
    config,
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    runFunctions: {
      runCreate: simulation.functionsById['run-create'].fn,
      runRead: simulation.functionsById['run-read'].fn,
      runCancel: simulation.functionsById['run-cancel'].fn,
    },
    jobStateMachineArns: {
      networkPrep: simulation.networkPrepStateMachine.stateMachine.stateMachineArn,
      demandBuild: simulation.demandBuildStateMachine.stateMachine.stateMachineArn,
    },
    agents: agents.runtimes,
  });
  let message = '';
  try {
    app.synth();
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  return [...message.matchAll(/has no build output at "([^"]+)"/g)].map((m) => m[1] ?? '');
}

function read(path: string): string {
  return readFileSync(join(REPO, path), 'utf8');
}

function functionMap(service: string): string[] {
  const path = `services/${service}/scripts/function-map.json`;
  return existsSync(join(REPO, path)) ? (JSON.parse(read(path)) as string[]) : [];
}

describe('built-code inventory vs deploy.yml', () => {
  const deploy = read('.github/workflows/deploy.yml');

  it('every ComponentFunction code path has a producer listed in deploy.yml', async () => {
    const paths = await missingPaths();
    // Lambda-owning stacks synthesize 30+ functions; guard against an empty scan.
    expect(paths.length).toBeGreaterThanOrEqual(25);
    const unproduced: string[] = [];
    for (const raw of paths) {
      const rel = relative(REPO, resolve(HERE, '..', raw))
        .split('\\')
        .join('/');
      const abs = raw.startsWith('/') ? relative(REPO, raw).split('\\').join('/') : rel;
      const zip = /^services\/agents\/(planning|evaluation)\/dist\/([\w-]+)\.zip$/.exec(abs);
      const dir = /^services\/([\w-]+)\/dist\/([\w-]+)$/.exec(abs);
      let produced = false;
      if (zip?.[1] !== undefined && zip[2] !== undefined) {
        produced =
          deploy.includes(`services/agents/${zip[1]}/build.py`) &&
          read(`services/agents/${zip[1]}/build.py`).includes(`"${zip[2]}"`);
      } else if (dir?.[1] !== undefined && dir[2] !== undefined) {
        const [, service, id] = dir;
        const viaScript = [...deploy.matchAll(/node (scripts\/[\w.-]+\.mjs)/g)].some((m) =>
          read(m[1] ?? '').includes(`services/${service}/dist/${id}`),
        );
        const viaPnpmBuild =
          /run: pnpm build/.test(deploy) &&
          functionMap(service).includes(id) &&
          read(`services/${service}/package.json`).includes('scripts/bundle.mjs');
        produced = viaScript || viaPnpmBuild;
      }
      if (!produced) unproduced.push(abs);
    }
    expect(unproduced).toEqual([]);
  });

  it('every Python AI function ships a .zip and every other function a directory', async () => {
    const paths = await missingPaths();
    const zips = paths.filter((p) => p.endsWith('.zip'));
    expect(zips.map((p) => p.split('/').pop()).sort()).toEqual([
      'evaluation-api.zip',
      'evaluation-worker.zip',
      'planning-api.zip',
      'planning-worker.zip',
    ]);
  });

  it('resolves pre-token and iot-authorizer paths inside the repo (no dist/ offset)', async () => {
    const paths = (await missingPaths()).map((p) => resolve(HERE, '..', p));
    for (const needle of ['services/api/dist/pre-token', 'services/realtime/dist/iot-authorizer']) {
      expect(paths.some((p) => relative(REPO, p).split('\\').join('/') === needle)).toBe(true);
    }
  });
});
