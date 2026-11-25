// `test/synth-scan.test.ts` — the whole-app synth scan, task 21.2.
//
// Every other suite synthesizes one stack with `Template.fromStack`. This one
// synthesizes the ENTIRE Infra_App — every stack, in the `bin/app.ts`
// app-assembly order, with the three shared aspects applied exactly as the entry
// point applies them — for both Environments, into a throwaway `cdk.out`
// directory, then asserts the cross-cutting invariants that no single-stack
// template can prove:
//
//   1. every taggable resource carries all three standard tags
//      (`simtj:env` / `simtj:stack` / `simtj:owner-spec`) — Req 5.4 / 19.3;
//   2. every physical name passes the `checkPhysicalName` casing for its kind
//      (`SimTJ-<Env>-` mixed, `simtj-<env>-` lower) — Req 8.5 / 13.1;
//   3. every `AWS::Logs::LogGroup` has the Environment retention (30 dev /
//      90 demo) and every `AWS::Lambda::Function` has `LoggingConfig.LogGroup`
//      with a JSON/structured format — Req 4.6 / 5.12;
//   4. no `AWS::IAM::User`, `AWS::IAM::AccessKey` or `AWS::Cognito::UserPoolUser`
//      anywhere (possession-based, admin-created identity) — Req 14.17 / 14.38;
//   5. no log configuration records request/response bodies or Step Functions
//      execution data — Req 18.7;
//   6. no IAM policy `Condition` keys on an email or a username — Req 14.41;
//   7. no function `Environment` holds a secret-shaped value — Req 16.6;
//   8. a raw recursive scan of the synthesized `cdk.out` finds neither the
//      `E2E_USER_PASSWORD` sentinel nor a `BEGIN PRIVATE KEY` literal — Req 3.10.
//
// The app is assembled with `App({ outdir })` pointed at an `os.tmpdir()` path
// and torn down in `afterAll`, so the test writes nothing under the repo and
// leaves no temp files. `E2E_USER_PASSWORD` is set to a sentinel BEFORE synth
// and restored afterwards: the CDK app reads it from nowhere (the E2E_Users_
// Secret is an empty placeholder, 14.36), and the raw scan proves the sentinel
// never reached any synthesized artifact.
//
// _Requirements: 3.10, 4.6, 5.4, 5.12, 8.5, 14.17, 14.38, 14.41, 16.6, 18.7, 19.3_

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { App, AspectPriority, Aspects } from 'aws-cdk-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import cdkJson from '../cdk.json' with { type: 'json' };
import { logGroupAspectFromConfig } from '../lib/aspects/log-groups.js';
import { TAG_ENV, TAG_OWNER_SPEC, TAG_STACK, TagAspect } from '../lib/aspects/tags.js';
import { type ContextReader, type InfraConfig, loadConfig } from '../lib/config.js';
import { envPrefix, lowerPrefix, runtimePrefix } from '../lib/naming.js';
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

/** The E2E password sentinel: set in the environment, must never leak to synth. */
const SENTINEL = 'SENTINEL_E2E_PW_DO_NOT_LEAK_abc123';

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
 * `bin/app.ts` order and applying the three shared aspects exactly as the entry
 * point does. Returns the cloud assembly so a test can read every stack's
 * synthesized template. No AWS credentials are needed: the account stays
 * unresolved and `SimtjStack` yields a region-only environment.
 */
function synthApp(env: Env, outdir: string): import('aws-cdk-lib/cx-api').CloudAssembly {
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
    artifactBucket: storage.artifactBucket,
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
    helperFunction: api.functionsById['helper'],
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

  Aspects.of(app).add(new TagAspect({ env: config.env }));
  Aspects.of(app).add(logGroupAspectFromConfig(config));

  if (ciAccess !== undefined) {
    Aspects.of(ciAccess).add(new TagAspect({ env: 'shared' }), {
      priority: AspectPriority.READONLY,
    });
  }

  return app.synth();
}

// ---------------------------------------------------------------------------
// Template model: a synthesized stack's resources, keyed by logical id.
// ---------------------------------------------------------------------------

interface Resource {
  Type: string;
  Properties?: Record<string, unknown>;
}

interface StackJson {
  stackName: string;
  resources: Record<string, Resource>;
}

/** All synthesized stacks of `assembly`, read straight from each template JSON. */
function stacksOf(assembly: import('aws-cdk-lib/cx-api').CloudAssembly): StackJson[] {
  return assembly.stacks.map((artifact) => ({
    stackName: artifact.stackName,
    resources: (artifact.template as { Resources?: Record<string, Resource> }).Resources ?? {},
  }));
}

/** Every resource across every stack of the assembly, flattened. */
function allResources(assembly: import('aws-cdk-lib/cx-api').CloudAssembly): Resource[] {
  return stacksOf(assembly).flatMap((s) => Object.values(s.resources));
}

/** Recursively collect every file path under `dir`. */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

/** Flatten the literal string fragments of a value or its `Fn::Join`. */
function joinText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && 'Fn::Join' in value) {
    const parts = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
    return parts.map((part) => (typeof part === 'string' ? part : joinText(part))).join('');
  }
  return '';
}

/**
 * Normalize a rendered `Tags` property to a `key → value` map. CloudFormation
 * emits tags either as an array of `{ Key, Value }` (most resource types) or as
 * a `{ key: value }` object (API Gateway v2). Returns `undefined` for any other
 * shape, which the caller treats as a violation.
 */
function normalizeTags(tags: unknown): Map<string, unknown> | undefined {
  const byKey = new Map<string, unknown>();
  if (Array.isArray(tags)) {
    for (const tag of tags as Array<{ Key?: unknown; Value?: unknown }>) {
      if (typeof tag.Key === 'string') byKey.set(tag.Key, tag.Value);
    }
    return byKey;
  }
  if (tags !== null && typeof tags === 'object') {
    for (const [key, value] of Object.entries(tags as Record<string, unknown>)) {
      byKey.set(key, value);
    }
    return byKey;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Synthesize both Environments once, into one temp cdk.out each.
// ---------------------------------------------------------------------------

let tempRoot: string | undefined;
let outdirs: Record<Env, string>;
let assemblies: Record<Env, import('aws-cdk-lib/cx-api').CloudAssembly>;
let savedSentinel: string | undefined;

beforeAll(() => {
  savedSentinel = process.env['E2E_USER_PASSWORD'];
  process.env['E2E_USER_PASSWORD'] = SENTINEL;

  tempRoot = mkdtempSync(join(tmpdir(), 'simtj-synth-scan-'));
  outdirs = {
    dev: join(tempRoot, 'dev'),
    demo: join(tempRoot, 'demo'),
  };
  assemblies = {
    dev: synthApp('dev', outdirs.dev),
    demo: synthApp('demo', outdirs.demo),
  };
});

afterAll(() => {
  if (savedSentinel === undefined) delete process.env['E2E_USER_PASSWORD'];
  else process.env['E2E_USER_PASSWORD'] = savedSentinel;

  if (tempRoot !== undefined) rmSync(tempRoot, { recursive: true, force: true });
});

describe('Feature: infrastructure-security — whole-app synth scan', () => {
  // ---- The app synthesizes at all --------------------------------------------

  it.each(ENVS)('synthesizes every stack of the %s app credential-free', (env) => {
    const stacks = stacksOf(assemblies[env]);
    // Twelve per-env stacks plus the account-scoped CI_Access_Stack.
    const names = stacks.map((s) => s.stackName).sort();
    expect(names).toContain(`${envPrefix(env)}Network`);
    expect(names).toContain(`${envPrefix(env)}Api`);
    expect(names).toContain(`${envPrefix(env)}Observability`);
    expect(names).toContain(CI_ACCESS_STACK_NAME);
    expect(stacks.length).toBeGreaterThanOrEqual(13);
  });

  // ---- Unique log group names (create-time "already exists" trap) -------------
  it.each(ENVS)('gives every log group in %s a unique literal name', (env) => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const stack of stacksOf(assemblies[env])) {
      for (const [logicalId, resource] of Object.entries(stack.resources)) {
        if (resource.Type !== 'AWS::Logs::LogGroup') continue;
        const name = resource.Properties?.['LogGroupName'];
        if (typeof name !== 'string') continue;
        const where = `${stack.stackName}/${logicalId}`;
        const first = seen.get(name);
        if (first !== undefined) duplicates.push(`${name}: ${first} and ${where}`);
        else seen.set(name, where);
      }
    }
    expect(duplicates).toEqual([]);
  });
  // ---- 1. Standard tags on every taggable resource (5.4 / 19.3) --------------

  it.each(ENVS)('stamps all three standard tags on every taggable resource in %s', (env) => {
    const offenders: string[] = [];
    for (const stack of stacksOf(assemblies[env])) {
      // The account-scoped CI_Access_Stack carries simtj:env = shared, not the
      // per-env value; its resources are tagged by the stack-scoped aspect, so
      // they still carry all three keys — only the env value differs.
      const expectedEnv = stack.stackName === CI_ACCESS_STACK_NAME ? 'shared' : env;
      for (const [logicalId, resource] of Object.entries(stack.resources)) {
        const tags = resource.Properties?.['Tags'];
        // Only resources that CloudFormation renders a `Tags` property for are
        // taggable; CDK omits the property on non-taggable types. CloudFormation
        // renders tags in one of two shapes depending on the resource type:
        // the common array of `{ Key, Value }` (S3, Lambda, IAM, DynamoDB, …) or
        // a `{ key: value }` map (API Gateway v2). Normalize both to one map.
        if (tags === undefined) continue;
        const byKey = normalizeTags(tags);
        if (byKey === undefined) {
          offenders.push(`${stack.stackName}/${logicalId}: unrecognized Tags shape`);
          continue;
        }
        for (const key of [TAG_ENV, TAG_STACK, TAG_OWNER_SPEC]) {
          if (!byKey.has(key)) offenders.push(`${stack.stackName}/${logicalId}: missing ${key}`);
        }
        if (byKey.get(TAG_ENV) !== expectedEnv) {
          offenders.push(
            `${stack.stackName}/${logicalId}: ${TAG_ENV}=${String(byKey.get(TAG_ENV))} != ${expectedEnv}`,
          );
        }
        if (byKey.get(TAG_STACK) !== stack.stackName) {
          offenders.push(`${stack.stackName}/${logicalId}: ${TAG_STACK} mismatch`);
        }
        const ownerSpec = byKey.get(TAG_OWNER_SPEC);
        if (typeof ownerSpec !== 'string' || ownerSpec.length === 0) {
          offenders.push(`${stack.stackName}/${logicalId}: empty ${TAG_OWNER_SPEC}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // ---- 2. Every physical name passes checkPhysicalName casing (8.5 / 13.1) ---

  it.each(ENVS)('gives every physical name the correct env-prefixed casing in %s', (env) => {
    const mixed = envPrefix(env);
    const lower = lowerPrefix(env);
    const runtime = runtimePrefix(env);

    // The physical-name property per resource type, and the casing it must use.
    // `lower` covers the services that require lowercase names; `mixed` covers
    // everything else. The AgentCore runtime is the single underscore exception.
    const mixedNames: Record<string, string> = {
      'AWS::IAM::Role': 'RoleName',
      'AWS::Lambda::Function': 'FunctionName',
      'AWS::DynamoDB::Table': 'TableName',
      'AWS::SNS::Topic': 'TopicName',
      'AWS::StepFunctions::StateMachine': 'StateMachineName',
    };
    const lowerNames: Record<string, string> = {
      'AWS::S3::Bucket': 'BucketName',
      'AWS::ECR::Repository': 'RepositoryName',
    };

    const offenders: string[] = [];
    // The account-scoped CI_Access_Stack names its resources `SimTJ-Shared-*`,
    // not the per-env prefix; its naming is a shared-scope concern covered by
    // the CI_Access_Stack suite, so exclude it from the per-env casing rule.
    const perEnvResources = stacksOf(assemblies[env])
      .filter((stack) => stack.stackName !== CI_ACCESS_STACK_NAME)
      .flatMap((stack) => Object.values(stack.resources));
    for (const resource of perEnvResources) {
      const props = resource.Properties ?? {};

      const mixedProp = mixedNames[resource.Type];
      if (mixedProp !== undefined) {
        const name = props[mixedProp];
        // A name may be a token (Ref/GetAtt) when CDK auto-names; only assert on
        // concrete literal names, which is where a casing bug would show.
        if (typeof name === 'string' && !name.startsWith(mixed)) {
          offenders.push(`${resource.Type} ${mixedProp}=${name} lacks ${mixed}`);
        }
      }

      const lowerProp = lowerNames[resource.Type];
      if (lowerProp !== undefined) {
        const name = props[lowerProp];
        if (typeof name === 'string' && !name.startsWith(lower)) {
          offenders.push(`${resource.Type} ${lowerProp}=${name} lacks ${lower}`);
        }
      }

      // Log-group names follow the service convention `/aws/<service>/...` and
      // embed the stack or function name, so they are not env-prefixed directly;
      // they are covered by the retention check below, not the name casing.

      // AgentCore runtime names use the underscore prefix with no hyphen.
      if (resource.Type === 'AWS::BedrockAgentCore::Runtime') {
        const name = props['AgentRuntimeName'];
        if (typeof name === 'string') {
          expect(name.startsWith(runtime), `${name} lacks ${runtime}`).toBe(true);
          expect(name).not.toContain('-');
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // ---- 3. Log retention + Lambda LoggingConfig (4.6 / 5.12) ------------------

  it.each(ENVS)('bounds every log group to the Environment retention in %s', (env) => {
    const expected = env === 'demo' ? 90 : 30;
    const offenders: string[] = [];
    for (const resource of allResources(assemblies[env])) {
      if (resource.Type !== 'AWS::Logs::LogGroup') continue;
      const retention = resource.Properties?.['RetentionInDays'];
      if (retention !== expected) {
        offenders.push(`log group retention ${String(retention)} != ${String(expected)}`);
      }
    }
    // There is at least one managed log group in the app.
    const logGroups = allResources(assemblies[env]).filter((r) => r.Type === 'AWS::Logs::LogGroup');
    expect(logGroups.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it.each(ENVS)('gives every Lambda function a JSON log group config in %s', (env) => {
    const offenders: string[] = [];
    let functionCount = 0;
    for (const stack of stacksOf(assemblies[env])) {
      for (const [logicalId, resource] of Object.entries(stack.resources)) {
        if (resource.Type !== 'AWS::Lambda::Function') continue;
        functionCount += 1;
        const config = resource.Properties?.['LoggingConfig'] as
          { LogGroup?: unknown; LogFormat?: unknown; ApplicationLogLevel?: unknown } | undefined;
        // A function with no explicit FunctionName is a framework/provider
        // function; name the offender by stack + logical id so the finding is
        // actionable (the design's LogGroupAspect row and risk R-10 require
        // these — custom resource providers, auto-delete providers — to carry a
        // managed log group too).
        const label = `${stack.stackName}/${logicalId}`;
        if (config === undefined) {
          offenders.push(`${label}: no LoggingConfig`);
          continue;
        }
        if (config.LogGroup === undefined || config.LogGroup === null || config.LogGroup === '') {
          offenders.push(`${label}: no LoggingConfig.LogGroup`);
        }
        // JSON format: either the L1 `LogFormat: JSON`, or the structured
        // `ApplicationLogLevel` the `ComponentFunction` sets (which only renders
        // under JSON log format).
        if (config.LogFormat !== 'JSON' && config.ApplicationLogLevel === undefined) {
          offenders.push(`${label}: LoggingConfig is not JSON/structured`);
        }
      }
    }
    expect(functionCount).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  // ---- 4. No console-user identity resources (14.17 / 14.38) -----------------

  it.each(ENVS)('creates no IAM user, access key or Cognito user-pool user in %s', (env) => {
    const forbidden = new Set([
      'AWS::IAM::User',
      'AWS::IAM::AccessKey',
      'AWS::Cognito::UserPoolUser',
    ]);
    const offenders = allResources(assemblies[env])
      .filter((r) => forbidden.has(r.Type))
      .map((r) => r.Type);
    expect(offenders).toEqual([]);
  });

  // ---- 5. No body / execution-data logging (18.7) ----------------------------

  it.each(ENVS)('records no Step Functions execution data and no request bodies in %s', (env) => {
    const offenders: string[] = [];
    for (const stack of stacksOf(assemblies[env])) {
      for (const [logicalId, resource] of Object.entries(stack.resources)) {
        if (resource.Type === 'AWS::StepFunctions::StateMachine') {
          const logging = resource.Properties?.['LoggingConfiguration'] as
            { IncludeExecutionData?: unknown; Level?: unknown } | undefined;
          if (logging?.IncludeExecutionData === true) {
            offenders.push(`${stack.stackName}/${logicalId}: IncludeExecutionData true`);
          }
          // The vended logs stay at ERROR, never the body-recording ALL.
          if (logging?.Level === 'ALL') {
            offenders.push(`${stack.stackName}/${logicalId}: log level ALL`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it.each(ENVS)(
    'writes no request/response body field in any API access log format in %s',
    (env) => {
      for (const resource of allResources(assemblies[env])) {
        if (resource.Type !== 'AWS::ApiGatewayV2::Stage') continue;
        const settings = resource.Properties?.['AccessLogSettings'] as
          { Format?: string } | undefined;
        const format = settings?.Format ?? '';
        expect(format.toLowerCase()).not.toContain('authorization');
        expect(format).not.toContain('body');
      }
    },
  );

  // ---- 6. No policy condition keyed on email or username (14.41) -------------

  it.each(ENVS)('keys no IAM policy condition on an email or username in %s', (env) => {
    // An email needs a dot-qualified domain; GitHub immutable OIDC subjects
    // (`repo:o@<id>/r@<id>:environment:e`) contain `@` but never match this.
    const emailLike = /[^\s@]+@[^\s@]+\.[^\s@]+/;
    const usernameClaim = /cognito:username|preferred_username|^username$|:username$/i;
    const offenders: string[] = [];

    const scanConditions = (statements: unknown): void => {
      if (!Array.isArray(statements)) return;
      for (const statement of statements) {
        const condition: unknown = (statement as { Condition?: unknown }).Condition;
        if (condition === null || typeof condition !== 'object') continue;
        for (const [operator, body] of Object.entries(condition as Record<string, unknown>)) {
          if (body === null || typeof body !== 'object') continue;
          for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
            if (usernameClaim.test(key)) {
              offenders.push(`condition key ${operator}.${key} keys on a username`);
            }
            const values = Array.isArray(value) ? value : [value];
            for (const entry of values) {
              const text = joinText(entry);
              if (emailLike.test(text)) {
                offenders.push(`condition ${operator}.${key} value matches an email`);
              }
              if (usernameClaim.test(text)) {
                offenders.push(`condition ${operator}.${key} value keys on a username`);
              }
            }
          }
        }
      }
    };

    for (const resource of allResources(assemblies[env])) {
      if (resource.Type === 'AWS::IAM::Policy' || resource.Type === 'AWS::IAM::ManagedPolicy') {
        const doc = resource.Properties?.['PolicyDocument'] as { Statement?: unknown } | undefined;
        scanConditions(doc?.Statement);
      }
      if (resource.Type === 'AWS::IAM::Role') {
        const assume = resource.Properties?.['AssumeRolePolicyDocument'] as
          { Statement?: unknown } | undefined;
        scanConditions(assume?.Statement);
        for (const policy of (resource.Properties?.['Policies'] as
          Array<{ PolicyDocument?: { Statement?: unknown } }> | undefined) ?? []) {
          scanConditions(policy.PolicyDocument?.Statement);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // ---- 7. No secret in any function environment (16.6) -----------------------

  it.each(ENVS)('carries no secret-shaped value in any function environment in %s', (env) => {
    const secretKey = /secret|password|passwd|token|apikey|api[_-]?key|private[_-]?key|credential/i;
    const safeSuffix = /(arn|name|path|uri|url|id)$/i;
    const offenders: string[] = [];
    for (const resource of allResources(assemblies[env])) {
      if (resource.Type !== 'AWS::Lambda::Function') continue;
      const vars = (
        resource.Properties?.['Environment'] as { Variables?: Record<string, unknown> } | undefined
      )?.Variables;
      for (const [key, value] of Object.entries(vars ?? {})) {
        // A secret-named key must point at a name/arn/path reference, never hold
        // a bare value.
        if (secretKey.test(key) && !safeSuffix.test(key)) {
          offenders.push(`env key ${key} is secret-shaped without a safe suffix`);
        }
        if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(joinText(value))) {
          offenders.push(`env key ${key} embeds a PEM private key`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // ---- 8. Raw cdk.out scan: no sentinel, no private key (3.10) ---------------

  it.each(ENVS)('leaks neither the sentinel nor a private key into the %s cdk.out', (env) => {
    const files = listFiles(outdirs[env]);
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (text.includes(SENTINEL)) offenders.push(`${file}: contains the E2E sentinel`);
      if (text.includes('BEGIN PRIVATE KEY')) offenders.push(`${file}: contains a private key`);
    }
    expect(offenders).toEqual([]);
  });

  it('kept the sentinel live in the process environment during synth', () => {
    // Guards the proof: if the sentinel were never set, the raw scan above would
    // pass vacuously. It is set in beforeAll and only restored in afterAll.
    expect(process.env['E2E_USER_PASSWORD']).toBe(SENTINEL);
  });
});
// ---------------------------------------------------------------------------
// S3 ARN shape and log-group removal (IR-033).
// ---------------------------------------------------------------------------
/** Render any template value to text; non-string Join parts become `<token>`. */
function renderTemplateValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && 'Fn::Join' in value) {
    const [sep, parts] = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'];
    return parts.map(renderTemplateValue).join(sep);
  }
  if (value !== null && typeof value === 'object' && 'Fn::Sub' in value) {
    const sub = value['Fn::Sub'];
    return renderTemplateValue(Array.isArray(sub) ? sub[0] : sub);
  }
  return '<token>';
}
/** Every rendered string (Join-flattened) under `value`. */
function collectRendered(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectRendered(v, out);
  } else if (value !== null && typeof value === 'object') {
    if ('Fn::Join' in value || 'Fn::Sub' in value) out.push(renderTemplateValue(value));
    for (const v of Object.values(value)) collectRendered(v, out);
  }
}
describe('Feature: infrastructure-security — S3 ARNs and log group removal', () => {
  it.each(ENVS)('every s3 ARN in %s has empty region and account fields', (env) => {
    const offenders: string[] = [];
    for (const artifact of assemblies[env].stacks) {
      const rendered: string[] = [];
      collectRendered(artifact.template, rendered);
      for (const text of rendered) {
        for (const m of text.matchAll(/arn:[^:\s]*:s3:([^:\s]*):([^:\s]*):/g)) {
          if (m[1] !== '' || m[2] !== '') offenders.push(`${artifact.stackName}: ${text}`);
        }
      }
    }
    expect([...new Set(offenders)]).toEqual([]);
  });
  it.each(ENVS)('every AWS::Logs::LogGroup follows cfg.removal in %s', (env) => {
    const expected = env === 'demo' ? 'Retain' : 'Delete';
    const offenders: string[] = [];
    let count = 0;
    for (const artifact of assemblies[env].stacks) {
      const resources =
        (artifact.template as { Resources?: Record<string, Resource & Record<string, unknown>> })
          .Resources ?? {};
      for (const [id, r] of Object.entries(resources)) {
        if (r.Type !== 'AWS::Logs::LogGroup') continue;
        count += 1;
        if (r['DeletionPolicy'] !== expected || r['UpdateReplacePolicy'] !== expected) {
          offenders.push(`${artifact.stackName}/${id}`);
        }
      }
    }
    expect(count).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
