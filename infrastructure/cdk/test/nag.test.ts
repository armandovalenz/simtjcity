// `test/nag.test.ts` — the authoritative cdk-nag gate, task 23.2.
//
// Requirement 3 criterion 11 has two halves, and this suite asserts both:
//
//   1. Synth reports ZERO *unsuppressed* `AwsSolutions` errors. The suite builds
//      the WHOLE Infra_App for BOTH Environments (`dev`, `demo`) in the exact
//      `bin/app.ts` app-assembly order, applies the three shared aspects through
//      the real `applyNagChecks(app)` entry point (which adds
//      `AwsSolutionsChecks` and registers `applyNagSuppressions` on every stack),
//      synthesizes once, and then collects cdk-nag findings per stack via
//      `Annotations.fromStack(stack).findError(...)`. It asserts no `AwsSolutions-*`
//      ERROR survives on any stack of either Environment, including the shared
//      `SimTJ-Shared-CiAccess` stack. A new unsuppressed finding — from a new
//      resource, or the recent `log-groups.ts` managed-log-group additions on the
//      four CustomResourceProvider handlers — would fail here.
//
//   2. Every suppression carries a rule ID and a written reason. The suite walks
//      the exported `NAG_SUPPRESSIONS` registry and every exported suppression
//      constant array and asserts each entry has a non-empty, `AwsSolutions-`
//      shaped `id`, a `reason` of at least cdk-nag's 10-character minimum, and —
//      where `appliesTo` is present — only non-empty targets. No suppression may
//      be registered without a reviewer-readable justification.
//
// The whole-app nag synth is heavy, so the expensive assembly + synth happens
// ONCE in `beforeAll` for each Environment; every assertion reads the collected
// annotations. The app is assembled into an `os.tmpdir()` `cdk.out` and torn
// down in `afterAll`, so the test writes nothing under the repo. No AWS
// credentials are needed: the account stays unresolved, `SimtjStack` yields a
// region-only environment, and no `fromLookup` runs — the synth is byte-stable.
//
// _Requirements: 3.11_

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Annotations, Match } from 'aws-cdk-lib/assertions';
import { App, AspectPriority, Aspects, Stack } from 'aws-cdk-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import cdkJson from '../cdk.json' with { type: 'json' };
import { applyNagChecks } from '../lib/aspects/nag.js';
import { logGroupAspectFromConfig } from '../lib/aspects/log-groups.js';
import { TagAspect } from '../lib/aspects/tags.js';
import { type ContextReader, type InfraConfig, loadConfig } from '../lib/config.js';
import { envPrefix } from '../lib/naming.js';
import {
  AGENTS_STACK_IAM5_SUPPRESSIONS,
  AGENTS_STACK_PATH_SUPPRESSIONS,
  API_STACK_PATH_SUPPRESSIONS,
  API_STACK_SUPPRESSIONS,
  ARTIFACT_BUCKET_SUPPRESSIONS,
  AUTH_STACK_PATH_SUPPRESSIONS,
  AUTH_STACK_SUPPRESSIONS,
  CI_ACCESS_STACK_SUPPRESSIONS,
  IOT_LOGGING_ROLE_SUPPRESSION,
  NAG_SUPPRESSIONS,
  REALTIME_STACK_PATH_SUPPRESSIONS,
  SIMULATION_STACK_SUPPRESSIONS,
  WEB_DISTRIBUTION_SUPPRESSIONS,
  WEB_STACK_PATH_SUPPRESSIONS,
  type NagSuppression,
} from '../lib/nag-suppressions.js';
import { AgentsStack } from '../lib/stacks/agents-stack.js';
import { ImagesStack } from '../lib/stacks/images-stack.js';
import { ApiStack } from '../lib/stacks/api-stack.js';
import { AuthStack } from '../lib/stacks/auth-stack.js';
import { CiAccessStack, CI_ACCESS_STACK_NAME } from '../lib/stacks/ci-access-stack.js';
import { CostStack } from '../lib/stacks/cost-stack.js';
import { MetadataStack } from '../lib/stacks/metadata-stack.js';
import { NetworkStack } from '../lib/stacks/network-stack.js';
import { ObservabilityStack } from '../lib/stacks/observability-stack.js';
import { RealtimeStack } from '../lib/stacks/realtime-stack.js';
import { SimulationStack } from '../lib/stacks/simulation-stack.js';
import { StorageStack } from '../lib/stacks/storage-stack.js';
import { WebCertStack } from '../lib/stacks/web-cert-stack.js';
import { WebStack } from '../lib/stacks/web-stack.js';

type Env = 'dev' | 'demo';

const ENVS = ['dev', 'demo'] as const;

/** The committed `context.environments` block, reused as the synth context. */
const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

/** A `ContextReader` over the committed env block plus a top-level override map. */
function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

/**
 * Assemble the WHOLE app for `env` into `outdir`, wiring every stack in the
 * `bin/app.ts` order and applying the three shared aspects EXACTLY as the entry
 * point does — crucially through the real `applyNagChecks(app)`, so the same
 * `AwsSolutionsChecks` rule pack and the same `applyNagSuppressions(stack)`
 * registration run here as in production synth. Returns the `App` and the list
 * of every `Stack` instance so the caller can collect cdk-nag annotations per
 * stack. No AWS credentials are needed: the account stays unresolved and
 * `SimtjStack` yields a region-only environment.
 */
function assembleApp(env: Env, outdir: string): { app: App; stacks: Stack[] } {
  const config: InfraConfig = loadConfig(reader({ env, region: 'us-west-2' }), process.env);
  const app = new App({ outdir, context: { environments: COMMITTED, env, region: 'us-west-2' } });
  const p = (name: string): string => `${config.envPrefix}${name}`;

  const network = new NetworkStack(app, p('Network'), { config });
  const storage = new StorageStack(app, p('Storage'), { config });
  const metadata = new MetadataStack(app, p('Metadata'), { config });
  const cost = new CostStack(app, p('Cost'), { config });
  const webCert = new WebCertStack(app, p('WebCert'), {
    config,
    region: 'us-east-1',
    crossRegionReferences: true,
  });
  const auth = new AuthStack(app, p('Auth'), {
    config,
    crossRegionReferences: true,
    ...(webCert.authCertificate !== undefined ? { authCertificate: webCert.authCertificate } : {}),
  });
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
  const realtime = new RealtimeStack(app, p('Realtime'), {
    config,
    ownerSpec: 'realtime-mqtt',
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
  });
  const api = new ApiStack(app, p('Api'), {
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
  new WebStack(app, p('Web'), {
    config,
    crossRegionReferences: true,
    webCertificate: webCert.webCertificate,
    userPool: auth.userPool,
    cognitoClientId: auth.publicClient.userPoolClientId,
    cognitoDomainUrl: auth.cognitoDomainUrl,
    apiBaseUrl: api.apiBaseUrl,
    iotEndpointAddress: realtime.iotEndpointAddress,
    ...(cost.fallbackFlag !== undefined
      ? { fallbackFlagParameterName: `/simtj/${config.env}/flags/fallbackMode` }
      : {}),
  });
  const projectDeleteOnFailureQueue = api.projectDeleteWorker.onFailureQueue;
  if (projectDeleteOnFailureQueue === undefined) {
    throw new Error('project-delete-worker has no on-failure queue');
  }
  new ObservabilityStack(app, p('Observability'), {
    config,
    runStateMachine: simulation.runStateMachine.stateMachine,
    networkPrepStateMachine: simulation.networkPrepStateMachine.stateMachine,
    demandBuildStateMachine: simulation.demandBuildStateMachine.stateMachine,
    functions: [
      ...auth.functions,
      ...simulation.functions,
      ...realtime.functions,
      ...api.functions,
    ],
    httpApiId: api.httpApi.apiId,
    apiStageName: api.defaultStage.stageName,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    preTokenTrigger: auth.preTokenTrigger,
    sesConfigurationSetName: auth.configurationSetName,
    projectDeleteOnFailureQueue,
  });

  const ciAccess =
    config.githubRepo !== undefined
      ? new CiAccessStack(app, CI_ACCESS_STACK_NAME, {
          config,
          githubRepo: config.githubRepo,
          githubOwnerId: config.githubOwnerId as number,
          githubRepoId: config.githubRepoId as number,
        })
      : undefined;

  // The three shared aspects, applied exactly as `bin/app.ts` applies them. The
  // key difference from `synth-scan.test.ts` is that this suite runs the REAL
  // `applyNagChecks(app)`, so `AwsSolutionsChecks` and the suppression
  // registration are the production pipeline, not a re-implementation.
  Aspects.of(app).add(new TagAspect({ env: config.env }));
  Aspects.of(app).add(logGroupAspectFromConfig(config));
  applyNagChecks(app);

  if (ciAccess !== undefined) {
    Aspects.of(ciAccess).add(new TagAspect({ env: 'shared' }), {
      priority: AspectPriority.READONLY,
    });
  }

  const stacks = app.node.children.filter((c): c is Stack => Stack.isStack(c));

  return { app, stacks };
}

// ---------------------------------------------------------------------------
// Synthesize both Environments once, into one temp cdk.out each.
// ---------------------------------------------------------------------------

let tempRoot: string | undefined;
let apps: Record<Env, { app: App; stacks: Stack[] }>;

beforeAll(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'simtj-nag-'));
  apps = {
    dev: assembleApp('dev', join(tempRoot, 'dev')),
    demo: assembleApp('demo', join(tempRoot, 'demo')),
  };
  // Run synthesis once per Environment so the cdk-nag aspect visits every
  // construct and records its findings as stack annotations. `Annotations.from
  // Stack` reads those annotations below.
  apps.dev.app.synth();
  apps.demo.app.synth();
});

afterAll(() => {
  if (tempRoot !== undefined) rmSync(tempRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Part 1 — zero unsuppressed AwsSolutions ERROR findings (3.11, first half).
// ---------------------------------------------------------------------------

describe('Feature: infrastructure-security — cdk-nag gate (3.11)', () => {
  it.each(ENVS)('assembles every stack of the %s app including CiAccess', (env) => {
    const names = apps[env].stacks.map((s) => s.stackName).sort();
    expect(names).toContain(`${envPrefix(env)}Network`);
    expect(names).toContain(`${envPrefix(env)}Api`);
    expect(names).toContain(`${envPrefix(env)}Web`);
    expect(names).toContain(`${envPrefix(env)}Observability`);
    expect(names).toContain(CI_ACCESS_STACK_NAME);
    // Twelve per-env stacks plus the account-scoped CI_Access_Stack.
    expect(apps[env].stacks.length).toBeGreaterThanOrEqual(13);
  });

  it.each(ENVS)(
    'reports zero unsuppressed AwsSolutions ERROR findings across every %s stack',
    (env) => {
      const offenders: string[] = [];
      for (const stack of apps[env].stacks) {
        const errors = Annotations.fromStack(stack).findError(
          '*',
          Match.stringLikeRegexp('AwsSolutions-.*'),
        );
        for (const error of errors) {
          // The finding entry carries the rule message under `entry.data`; name
          // the stack and the message so a regression is directly actionable.
          const message =
            typeof error.entry.data === 'string'
              ? error.entry.data
              : JSON.stringify(error.entry.data);
          offenders.push(`${stack.stackName} @ ${error.id}: ${message}`);
        }
      }
      expect(offenders).toEqual([]);
    },
  );

  it.each(ENVS)(
    'reports zero AwsSolutions ERROR on the shared CiAccess stack in the %s app',
    (env) => {
      const ciAccess = apps[env].stacks.find((s) => s.stackName === CI_ACCESS_STACK_NAME);
      expect(ciAccess).toBeDefined();
      const errors = Annotations.fromStack(ciAccess as Stack).findError(
        '*',
        Match.stringLikeRegexp('AwsSolutions-.*'),
      );
      expect(errors.map((e) => `${e.id}: ${JSON.stringify(e.entry.data)}`)).toEqual([]);
    },
  );
});

// ---------------------------------------------------------------------------
// Part 2 — registry hygiene: every suppression has an id + reason (3.11, 2nd).
// ---------------------------------------------------------------------------

/** cdk-nag's own minimum reason length. */
const MIN_REASON_LENGTH = 10;

/** A rule-id shape: `AwsSolutions-<Pack><n>`, e.g. `AwsSolutions-IAM5`. */
const RULE_ID_SHAPE = /^AwsSolutions-[A-Z]+[0-9]+$/;

/**
 * Every exported suppression constant, named for the failure message. The
 * registry (`NAG_SUPPRESSIONS`) is validated separately below; these are the
 * underlying arrays each stack applies, plus the single owner-only IoT logging
 * role entry applied inside the Realtime_Stack rather than through the registry.
 */
const SUPPRESSION_ARRAYS: Record<string, readonly NagSuppression[]> = {
  WEB_DISTRIBUTION_SUPPRESSIONS,
  WEB_STACK_PATH_SUPPRESSIONS,
  ARTIFACT_BUCKET_SUPPRESSIONS,
  AUTH_STACK_SUPPRESSIONS,
  AUTH_STACK_PATH_SUPPRESSIONS,
  AGENTS_STACK_PATH_SUPPRESSIONS,
  AGENTS_STACK_IAM5_SUPPRESSIONS,
  SIMULATION_STACK_SUPPRESSIONS,
  REALTIME_STACK_PATH_SUPPRESSIONS,
  API_STACK_SUPPRESSIONS,
  API_STACK_PATH_SUPPRESSIONS,
  CI_ACCESS_STACK_SUPPRESSIONS,
  IOT_LOGGING_ROLE_SUPPRESSION: [IOT_LOGGING_ROLE_SUPPRESSION],
};

/** Assert one suppression entry satisfies the 3.11 hygiene contract. */
function assertEntry(label: string, entry: NagSuppression, offenders: string[]): void {
  if (typeof entry.id !== 'string' || entry.id.length === 0) {
    offenders.push(`${label}: empty id`);
  } else if (!RULE_ID_SHAPE.test(entry.id)) {
    offenders.push(`${label}: id "${entry.id}" is not an AwsSolutions rule-id shape`);
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim().length < MIN_REASON_LENGTH) {
    offenders.push(`${label}: reason shorter than ${String(MIN_REASON_LENGTH)} chars`);
  }
  if (entry.appliesTo !== undefined) {
    if (entry.appliesTo.length === 0) {
      offenders.push(`${label}: appliesTo present but empty`);
    }
    entry.appliesTo.forEach((target, i) => {
      // A target is an exact finding string or cdk-nag's `{ regex: '/.../' }`.
      const text = typeof target === 'string' ? target : target.regex;
      if (typeof text !== 'string' || text.trim().length === 0) {
        offenders.push(`${label}: appliesTo[${String(i)}] is empty`);
      }
    });
  }
}

describe('Feature: infrastructure-security — suppression registry hygiene (3.11)', () => {
  it('gives every exported suppression a rule-id-shaped id and a non-empty reason', () => {
    const offenders: string[] = [];
    for (const [name, entries] of Object.entries(SUPPRESSION_ARRAYS)) {
      entries.forEach((entry, i) => {
        assertEntry(`${name}[${String(i)}]`, entry, offenders);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('gives every NAG_SUPPRESSIONS registry entry (stack + paths) an id and reason', () => {
    const offenders: string[] = [];
    for (const [key, set] of Object.entries(NAG_SUPPRESSIONS)) {
      (set.stack ?? []).forEach((entry, i) => {
        assertEntry(`NAG_SUPPRESSIONS.${key}.stack[${String(i)}]`, entry, offenders);
      });
      (set.paths ?? []).forEach((entry, i) => {
        assertEntry(`NAG_SUPPRESSIONS.${key}.paths[${String(i)}]`, entry, offenders);
        if (typeof entry.path !== 'string' || entry.path.trim().length === 0) {
          offenders.push(`NAG_SUPPRESSIONS.${key}.paths[${String(i)}]: empty path`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('registers at least one suppression for every stack key the registry names', () => {
    // Guards against a registry key wired to an empty set (which would silently
    // apply nothing). Every key must carry at least one stack or path entry.
    const emptyKeys: string[] = [];
    for (const [key, set] of Object.entries(NAG_SUPPRESSIONS)) {
      const count = (set.stack?.length ?? 0) + (set.paths?.length ?? 0);
      if (count === 0) emptyKeys.push(key);
    }
    expect(emptyKeys).toEqual([]);
  });
});
