// `lib/stacks/simulation-stack.test.ts` — the full `Template.fromStack` unit
// suite for the Simulation_Stack (`SimTJ-<Env>-Simulation`), task 14.3. It
// consolidates the 14.1 foundation smoke block and the 14.2 counts into one
// file (one file per stack, no duplication) and expands them into the full
// assertion suite the task calls for, synthesized for `dev` and `demo` from the
// committed `cdk.json` through the same `loadConfig(reader, {})` pattern the
// other stack tests use.
//
// The stack is the run-lifecycle compute plane (design "Simulation_Stack",
// IS-4; Requirement 11 run lifecycle, Requirements 4/5 compute). This suite
// pins, for both Environments:
//
//   - the SUMO ECR repository `simtj-<env>-sumo-runner`: IMMUTABLE tags, scan on
//     push, keep-10 lifecycle, RETAIN + no empty-on-delete in demo / DESTROY +
//     empty-on-delete in dev (11.8, 5.13, 8.7);
//   - the ECS cluster `SimTJ-<Env>-Sim`, Fargate-only (no EC2 capacity) (11.6);
//   - the three ARM64/LINUX Fargate task definitions (sumo, network-prep with
//     command `prepare-network`, demand-build with `build-demand`), CPU/mem from
//     config, two roles each (task + execution), the execution roles' ECR pull
//     on `simtj-<env>-sumo-runner` + own-log-group writes (11.7, 3.5), the SUMO
//     task role's S3 scopes (3.4) and IoT publish grant (12.3);
//   - the nine arm64 lifecycle Lambdas, run-create reserved concurrency =
//     maxConcurrentRuns, each with its own log group + JSON logging, and the
//     run-finalizer / run-create policy scopes (5.9, 7.2, 19.4);
//   - the three STANDARD state machines with ERROR vended logging to
//     `/aws/vendedlogs/states/<name>`, the run machine's role scopes
//     (ecs:RunTask + the ecs:cluster ArnEquals condition, iam:PassRole on
//     exactly the sumo roles, lambda:InvokeFunction on the run lifecycle
//     functions), and the finalizer-bypass check against the synthesized run
//     definition (11.1–11.5, 11.10, 4.3–4.5, 3.6);
//   - the reconciler EventBridge rule targeting run-reconciler with its invoke
//     permission;
//   - the per-env machine timeouts and the sumoCpu config-rejection path (5.7,
//     5.8).

import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { type AslDefinition, findValidationBypass, readAslStates } from '../asl-check.js';

/** The synthesized top-level ASL shape, which also carries StartAt + timeout. */
interface FullAslDefinition extends AslDefinition {
  StartAt: string;
  TimeoutSeconds: number;
}
import { ImagesStack } from './images-stack.js';
import { MetadataStack } from './metadata-stack.js';
import { NetworkStack } from './network-stack.js';
import { StorageStack } from './storage-stack.js';
import { CostStack } from './cost-stack.js';
import { SimulationStack } from './simulation-stack.js';

type Env = 'dev' | 'demo';

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

function configFor(env: Env, extra: Record<string, unknown> = {}): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2', ...extra }), {});
}

/** Build the Simulation_Stack with its real upstream stacks as typed props. */
function simulationStack(env: Env, config: InfraConfig = configFor(env)): SimulationStack {
  const app = new App();
  const prefix = config.envPrefix;
  const network = new NetworkStack(app, `${prefix}Network`, { config });
  const storage = new StorageStack(app, `${prefix}Storage`, { config });
  const metadata = new MetadataStack(app, `${prefix}Metadata`, { config });
  const cost = new CostStack(app, `${prefix}Cost`, { config });
  const images = new ImagesStack(app, `${prefix}Images`, { config });
  return new SimulationStack(app, `${prefix}Simulation`, {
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
}

function templateFor(env: Env): Template {
  return Template.fromStack(simulationStack(env));
}

const ENVS = ['dev', 'demo'] as const;

// ---------------------------------------------------------------------------
// Template helpers. A rendered ARN is usually a `Fn::Join` of literal fragments
// and CloudFormation intrinsics; `joinText` flattens the literal parts so a
// test can match on the resource path without caring about the token structure.
// ---------------------------------------------------------------------------

/** Concatenate the literal string fragments of a `Fn::Join` (ignoring tokens). */
function joinText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && 'Fn::Join' in value) {
    const parts = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
    return parts.map((p) => (typeof p === 'string' ? p : joinText(p))).join('');
  }
  return '';
}

/** Assert that `items` holds exactly one element and return it (narrowing). */
function only<T>(items: T[]): T {
  expect(items).toHaveLength(1);
  const [first] = items;
  if (first === undefined) throw new Error('expected exactly one element');
  return first;
}

/** Narrow an optional value to defined, failing the test if absent. */
function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

/** Flatten a statement's `Action` (string or string[]) to a string array. */
function actionsOf(statement: { Action?: unknown }): string[] {
  const a = statement.Action;
  if (typeof a === 'string') return [a];
  if (Array.isArray(a)) return a.filter((x): x is string => typeof x === 'string');
  return [];
}

/** Flatten a statement's `Resource` (string, intrinsic, or array) to literal text. */
function resourceTexts(statement: { Resource?: unknown }): string[] {
  const r = statement.Resource;
  if (Array.isArray(r)) return r.map(joinText);
  return [joinText(r)];
}

interface Statement {
  Action?: unknown;
  Resource?: unknown;
  Effect?: string;
  Condition?: Record<string, Record<string, unknown>>;
}

interface PolicyResource {
  Properties: {
    PolicyDocument: { Statement: Statement[] };
    Roles?: Array<{ Ref?: string }>;
  };
}

/** The logical id of an IAM role matched by its `RoleName`, or by description. */
function roleLogicalIdByName(template: Template, roleName: string): string | undefined {
  const roles = template.findResources('AWS::IAM::Role');
  for (const [logicalId, role] of Object.entries(roles)) {
    const name = (role as { Properties?: { RoleName?: string } }).Properties?.RoleName;
    if (name === roleName) return logicalId;
  }
  return undefined;
}

/** The logical id of the state-machine role matched by its `Description`. */
function machineRoleLogicalId(template: Template, env: Env, machine: string): string {
  const envWord = env === 'dev' ? 'dev' : 'demo';
  const roles = template.findResources('AWS::IAM::Role');
  for (const [logicalId, role] of Object.entries(roles)) {
    const desc = (role as { Properties?: { Description?: string } }).Properties?.Description;
    if (desc === `SimTJ ${envWord} ${machine} state-machine role`) return logicalId;
  }
  throw new Error(`no ${machine} state-machine role found`);
}

/** Every statement across the IAM policies attached to the role `roleId`. */
function statementsForRole(template: Template, roleId: string): Statement[] {
  const policies = template.findResources('AWS::IAM::Policy');
  const out: Statement[] = [];
  for (const policy of Object.values(policies)) {
    const props = (policy as PolicyResource).Properties;
    const attached = (props.Roles ?? []).some((ref) => ref.Ref === roleId);
    if (attached) out.push(...props.PolicyDocument.Statement);
  }
  return out;
}

/** Statements attached to the run state-machine role. */
function runMachineStatements(template: Template, env: Env): Statement[] {
  return statementsForRole(template, machineRoleLogicalId(template, env, 'run'));
}

/** The synthesized ASL definition of a state machine, matched by its name. */
function machineDefinition(template: Template, machineName: string): FullAslDefinition {
  const machines = template.findResources('AWS::StepFunctions::StateMachine');
  for (const machine of Object.values(machines)) {
    const props = (
      machine as {
        Properties: { StateMachineName?: string; DefinitionString?: unknown };
      }
    ).Properties;
    if (props.StateMachineName === machineName) {
      const defString = joinText(props.DefinitionString);
      return JSON.parse(defString) as FullAslDefinition;
    }
  }
  throw new Error(`no state machine named ${machineName}`);
}

/** The container definitions of a task definition matched by its `Family`. */
function taskDefByFamily(template: Template, family: string): Record<string, unknown> {
  const defs = template.findResources('AWS::ECS::TaskDefinition');
  for (const def of Object.values(defs)) {
    const props = (def as { Properties: Record<string, unknown> }).Properties;
    if (props['Family'] === family) return props;
  }
  throw new Error(`no task definition with family ${family}`);
}

/** The logical id of a Lambda function matched by its `FunctionName`. */
function functionLogicalIdByName(template: Template, functionName: string): string {
  const fns = template.findResources('AWS::Lambda::Function');
  for (const [logicalId, fn] of Object.entries(fns)) {
    const name = (fn as { Properties?: { FunctionName?: string } }).Properties?.FunctionName;
    if (name === functionName) return logicalId;
  }
  throw new Error(`no function named ${functionName}`);
}

const prefixWord = (env: Env): string => (env === 'dev' ? 'Dev' : 'Demo');
const lowerWord = (env: Env): string => (env === 'dev' ? 'dev' : 'demo');

describe('Feature: infrastructure-security — Simulation_Stack', () => {
  // ---- Stack identity ------------------------------------------------------

  it('names the stack SimTJ-Dev-Simulation / SimTJ-Demo-Simulation', () => {
    expect(simulationStack('dev').stackName).toBe('SimTJ-Dev-Simulation');
    expect(simulationStack('demo').stackName).toBe('SimTJ-Demo-Simulation');
  });

  it.each(ENVS)('sets ownerSpec metadata to simulation-lifecycle in %s', (env) => {
    expect(simulationStack(env).ownerSpec).toBe('simulation-lifecycle');
  });

  // ---- SUMO ECR repository: owned by the Images_Stack (IS-6) ----------------
  it.each(ENVS)('creates no ECR repository in %s (the Images_Stack owns it)', (env) => {
    templateFor(env).resourceCountIs('AWS::ECR::Repository', 0);
  });
  // ---- ECS cluster (11.6) --------------------------------------------------

  it.each(ENVS)('creates exactly one Fargate cluster named SimTJ-<Env>-Sim in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::ECS::Cluster', 1);
    template.hasResourceProperties('AWS::ECS::Cluster', {
      ClusterName: `SimTJ-${prefixWord(env)}-Sim`,
    });
  });

  it.each(ENVS)('attaches no EC2 capacity provider to the cluster (Fargate-only) in %s', (env) => {
    const template = templateFor(env);
    // No capacity-provider association naming an Auto Scaling group, and no
    // AWS::ECS::CapacityProvider (those back EC2 capacity).
    template.resourceCountIs('AWS::ECS::CapacityProvider', 0);
    const associations = template.findResources('AWS::ECS::ClusterCapacityProviderAssociations');
    for (const assoc of Object.values(associations)) {
      const providers = (assoc as { Properties: { CapacityProviders?: unknown[] } }).Properties
        .CapacityProviders;
      for (const p of providers ?? []) {
        expect(['FARGATE', 'FARGATE_SPOT']).toContain(p);
      }
    }
    // No launch configuration / ASG for container instances.
    template.resourceCountIs('AWS::AutoScaling::AutoScalingGroup', 0);
  });

  // ---- Fargate task definitions (3.4, 3.5, 5.8, 11.6, 11.7) ----------------

  it.each(ENVS)('creates exactly three ARM64/LINUX Fargate task definitions in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::ECS::TaskDefinition', 3);
    for (const def of Object.values(template.findResources('AWS::ECS::TaskDefinition'))) {
      const platform = (def as { Properties: { RuntimePlatform?: unknown } }).Properties
        .RuntimePlatform;
      expect(platform).toEqual({ CpuArchitecture: 'ARM64', OperatingSystemFamily: 'LINUX' });
    }
  });

  it.each(ENVS)('names the task-definition families simtj-<env>-<job> in %s', (env) => {
    const template = templateFor(env);
    for (const job of ['sumo', 'network-prep', 'demand-build'] as const) {
      expect(taskDefByFamily(template, `simtj-${lowerWord(env)}-${job}`)).toBeDefined();
    }
  });

  it.each(ENVS)(
    'gives sumo sumoCpu/sumoMemoryMiB and the prep jobs prepCpu/prepMemoryMiB in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      const sumo = taskDefByFamily(template, `simtj-${lowerWord(env)}-sumo`);
      expect(sumo['Cpu']).toBe(String(cfg.compute.sumoCpu));
      expect(sumo['Memory']).toBe(String(cfg.compute.sumoMemoryMiB));
      for (const job of ['network-prep', 'demand-build'] as const) {
        const def = taskDefByFamily(template, `simtj-${lowerWord(env)}-${job}`);
        expect(def['Cpu']).toBe(String(cfg.compute.prepCpu));
        expect(def['Memory']).toBe(String(cfg.compute.prepMemoryMiB));
      }
    },
  );

  it.each(ENVS)(
    'sets the container command per job: run, prepare-network, build-demand (SR-07) in %s',
    (env) => {
      const template = templateFor(env);
      const container = (def: Record<string, unknown>): Record<string, unknown> =>
        required((def['ContainerDefinitions'] as Record<string, unknown>[])[0], 'no container');
      expect(
        container(taskDefByFamily(template, `simtj-${lowerWord(env)}-network-prep`))['Command'],
      ).toEqual(['prepare-network']);
      expect(
        container(taskDefByFamily(template, `simtj-${lowerWord(env)}-demand-build`))['Command'],
      ).toEqual(['build-demand']);
      expect(
        container(taskDefByFamily(template, `simtj-${lowerWord(env)}-sumo`))['Command'],
      ).toEqual(['run']);
    },
  );

  it.each(ENVS)(
    'sets stopTimeout 30 s and the runner environment on the sumo container (SR-07) in %s',
    (env) => {
      const template = templateFor(env);
      const container = (family: string): Record<string, unknown> =>
        required(
          (
            taskDefByFamily(template, family)['ContainerDefinitions'] as Record<string, unknown>[]
          )[0],
          'no container',
        );
      const envOf = (c: Record<string, unknown>): string[] =>
        ((c['Environment'] as Array<{ Name: string }> | undefined) ?? []).map((e) => e.Name).sort();
      const sumo = container(`simtj-${lowerWord(env)}-sumo`);
      expect(sumo['StopTimeout']).toBe(30);
      expect(envOf(sumo)).toEqual(
        ['ARTIFACT_BUCKET', 'IOT_DATA_ENDPOINT', 'SIMTJ_ENV', 'SIMULATIONS_TABLE'].sort(),
      );
      const sumoEnv = Object.fromEntries(
        (sumo['Environment'] as Array<{ Name: string; Value: unknown }>).map((e) => [
          e.Name,
          e.Value,
        ]),
      );
      expect(sumoEnv['SIMTJ_ENV']).toBe(lowerWord(env));
      // IR-044: both catalog versions on network-prep in dev only; never on sumo or demand-build.
      expect(envOf(container(`simtj-${lowerWord(env)}-network-prep`))).toEqual(
        [
          'ARTIFACT_BUCKET',
          'LIMITS_PARAMETER_PREFIX',
          'PROJECTS_TABLE',
          ...(env === 'dev' ? ['TRANSIT_CATALOG_VERSION', 'TRANSIT_STOP_CATALOG_VERSION'] : []),
        ].sort(),
      );
      if (env === 'dev') {
        const prepVars = Object.fromEntries(
          (
            container(`simtj-${lowerWord(env)}-network-prep`)['Environment'] as Array<{
              Name: string;
              Value: unknown;
            }>
          ).map((e) => [e.Name, e.Value]),
        );
        expect(prepVars['TRANSIT_CATALOG_VERSION']).toBe('transit-catalog-ac6d0fd7286b');
        expect(prepVars['TRANSIT_STOP_CATALOG_VERSION']).toBe('transit-stops-bfc0fedfb205');
      }
      const prepPrefix = (
        container(`simtj-${lowerWord(env)}-network-prep`)['Environment'] as Array<{
          Name: string;
          Value: unknown;
        }>
      ).find((e) => e.Name === 'LIMITS_PARAMETER_PREFIX');
      expect(prepPrefix?.Value).toBe(`/simtj/${lowerWord(env)}/limits`);
      const demand = container(`simtj-${lowerWord(env)}-demand-build`);
      expect(envOf(demand)).toEqual(
        ['ARTIFACT_BUCKET', 'LIMITS_PARAMETER_PREFIX', 'PROJECTS_TABLE'].sort(),
      );
      const prefix = (demand['Environment'] as Array<{ Name: string; Value: unknown }>).find(
        (e) => e.Name === 'LIMITS_PARAMETER_PREFIX',
      );
      expect(prefix?.Value).toBe(`/simtj/${lowerWord(env)}/limits`);
    },
  );

  it.each(ENVS)(
    'gives every run function the environment services/simulation reads (SR-08) in %s',
    (env) => {
      const template = templateFor(env);
      const variables = (id: string): Record<string, unknown> => {
        const fns = template.findResources('AWS::Lambda::Function', {
          Properties: { FunctionName: `SimTJ-${prefixWord(env)}-${id}` },
        });
        const fn = required(Object.values(fns)[0], `no function ${id}`);
        return (fn.Properties as { Environment: { Variables: Record<string, unknown> } })
          .Environment.Variables;
      };
      const common = [
        'ARTIFACTS_BUCKET',
        'ENVIRONMENT',
        'IOT_DATA_ENDPOINT',
        'LIMITS_PREFIX',
        'PROJECTS_TABLE',
        'RUN_STATE_MACHINE_ARN',
        'SIMULATIONS_TABLE',
      ];
      for (const id of [
        'run-create',
        'run-read',
        'run-cancel',
        'run-validator',
        'run-finalizer',
        'run-failure-handler',
        'run-reconciler',
      ]) {
        for (const name of common) expect(variables(id), `${id} ${name}`).toHaveProperty(name);
        expect(variables(id)['ENVIRONMENT']).toBe(lowerWord(env));
        expect(variables(id)['LIMITS_PREFIX']).toBe(`/simtj/${lowerWord(env)}/limits`);
      }
      // ECS_CLUSTER only where the function stops tasks.
      expect(variables('run-cancel')).toHaveProperty('ECS_CLUSTER', `SimTJ-${prefixWord(env)}-Sim`);
      expect(variables('run-failure-handler')).toHaveProperty(
        'ECS_CLUSTER',
        `SimTJ-${prefixWord(env)}-Sim`,
      );
      expect(variables('run-read')).not.toHaveProperty('ECS_CLUSTER');
      // The Fallback_Flag parameter exists in demo only (Cost_Stack, 7.1).
      if (env === 'demo') {
        expect(variables('run-create')['FALLBACK_FLAG_NAME']).toBe(
          '/simtj/demo/flags/fallbackMode',
        );
      } else {
        expect(variables('run-create')).not.toHaveProperty('FALLBACK_FLAG_NAME');
      }
      // The prep-failure handlers use the API AwsDb adapter.
      for (const id of ['network-prep-failure', 'demand-build-failure']) {
        expect(variables(id)).toMatchObject({ PROJECT_ITEMS_INDEX_NAME: 'ProjectItemsIndex' });
      }
    },
  );

  it.each(ENVS)(
    'references the image by <repo>@<digest> with the UNSET placeholder in %s',
    (env) => {
      const template = templateFor(env);
      for (const job of ['sumo', 'network-prep', 'demand-build'] as const) {
        const def = taskDefByFamily(template, `simtj-${lowerWord(env)}-${job}`);
        const container = required(
          (def['ContainerDefinitions'] as Record<string, unknown>[])[0],
          'no container',
        );
        expect(joinText(container['Image'])).toContain('@UNSET');
      }
    },
  );

  it.each(ENVS)(
    'gives each Fargate job its own task role and execution role (two per job) in %s',
    (env) => {
      const template = templateFor(env);
      for (const def of Object.values(template.findResources('AWS::ECS::TaskDefinition'))) {
        const props = (def as { Properties: { TaskRoleArn?: unknown; ExecutionRoleArn?: unknown } })
          .Properties;
        expect(props.TaskRoleArn).toBeDefined();
        expect(props.ExecutionRoleArn).toBeDefined();
      }
    },
  );

  it.each(ENVS)(
    'scopes each execution role to ECR pull on simtj-<env>-sumo-runner + own log-group writes (11.7, 3.5) in %s',
    (env) => {
      const template = templateFor(env);
      // The three Fargate execution roles are anonymous (no explicit RoleName),
      // so find them by their construct-assigned `Description`. Each carries ECR
      // pull on the SUMO repo and the own-log-group write only.
      const roles = template.findResources('AWS::IAM::Role');
      const execRoleIds = Object.entries(roles)
        .filter(([, r]) =>
          ((r as { Properties?: { Description?: string } }).Properties?.Description ?? '').includes(
            'execution role',
          ),
        )
        .map(([id]) => id);
      expect(execRoleIds.length).toBe(3);
      for (const roleId of execRoleIds) {
        const statements = statementsForRole(template, roleId);
        const ecr = only(statements.filter((s) => actionsOf(s).includes('ecr:BatchGetImage')));
        expect(actionsOf(ecr).sort()).toEqual(['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer']);
        const auth = only(
          statements.filter((s) => actionsOf(s).includes('ecr:GetAuthorizationToken')),
        );
        expect(actionsOf(auth)).toEqual(['ecr:GetAuthorizationToken']);
        expect(resourceTexts(auth)).toEqual(['*']);
        expect(resourceTexts(ecr).join(' ')).toContain(
          `repository/simtj-${lowerWord(env)}-sumo-runner`,
        );
        const logsStatement = only(
          statements.filter((s) => actionsOf(s).includes('logs:PutLogEvents')),
        );
        expect(actionsOf(logsStatement)).toContain('logs:CreateLogStream');
      }
    },
  );

  it.each(ENVS)(
    'scopes the sumo task role S3 to GetObject on inputs only and PutObject on run outputs only (3.4) in %s',
    (env) => {
      const template = templateFor(env);
      const roles = template.findResources('AWS::IAM::Role');
      const taskRoleId = Object.entries(roles).find(
        ([, r]) =>
          (r as { Properties?: { Description?: string } }).Properties?.Description ===
          `SimTJ ${lowerWord(env)} sumo task role`,
      )?.[0];
      const statements = statementsForRole(template, required(taskRoleId, 'no sumo task role'));

      const getObject = only(statements.filter((s) => actionsOf(s).includes('s3:GetObject')));
      const getResources = resourceTexts(getObject).join(' ');
      for (const area of ['revisions/*', 'versions/*', 'demand/*', 'runs/*/inputs/*']) {
        expect(getResources).toContain(area);
      }
      // GetObject must not grant write-side object access.
      expect(actionsOf(getObject)).not.toContain('s3:PutObject');

      const putObject = only(statements.filter((s) => actionsOf(s).includes('s3:PutObject')));
      const putResources = resourceTexts(putObject).join(' ');
      expect(putResources).toContain('runs/*/outputs/*');
      // PutObject is scoped to the run outputs area only, never the input areas.
      expect(putResources).not.toContain('/inputs/*');
    },
  );

  it.each(ENVS)(
    'grants the sumo task role iot:Publish on topic/simtj/<env>/projects/*/runs/* (12.3) in %s',
    (env) => {
      const template = templateFor(env);
      const roles = template.findResources('AWS::IAM::Role');
      const taskRoleId = Object.entries(roles).find(
        ([, r]) =>
          (r as { Properties?: { Description?: string } }).Properties?.Description ===
          `SimTJ ${lowerWord(env)} sumo task role`,
      )?.[0];
      const statements = statementsForRole(template, required(taskRoleId, 'no sumo task role'));
      const publish = only(statements.filter((s) => actionsOf(s).includes('iot:Publish')));
      expect(resourceTexts(publish).join(' ')).toContain(
        `topic/simtj/${lowerWord(env)}/projects/*/runs/*`,
      );
    },
  );

  // ---- Lifecycle Lambda functions (5.9, 7.2, 19.4) -------------------------

  it.each(ENVS)('creates ten arm64 lifecycle Lambda functions in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::Lambda::Function', 10);
    for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
      expect((fn.Properties as { Architectures: string[] }).Architectures).toEqual(['arm64']);
    }
  });

  it.each(ENVS)('names every lifecycle function SimTJ-<Env>-<id> in %s', (env) => {
    const template = templateFor(env);
    const expected = [
      'run-create',
      'run-read',
      'run-cancel',
      'run-validator',
      'run-finalizer',
      'run-failure-handler',
      'run-reconciler',
      'network-prep-failure',
      'demand-build-failure',
      'default-demand-trigger',
    ].map((id) => `SimTJ-${prefixWord(env)}-${id}`);
    const actual = Object.values(template.findResources('AWS::Lambda::Function'))
      .map((fn) => (fn.Properties as { FunctionName: string }).FunctionName)
      .sort();
    expect(actual).toEqual([...expected].sort());
  });

  it.each(ENVS)('gives run-create reserved concurrency = maxConcurrentRuns in %s', (env) => {
    const template = templateFor(env);
    const cfg = configFor(env);
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: `SimTJ-${prefixWord(env)}-run-create`,
      ReservedConcurrentExecutions: cfg.limits.maxConcurrentRuns,
    });
  });

  it.each(ENVS)(
    'gives every lifecycle function its own log group and JSON logging in %s',
    (env) => {
      const template = templateFor(env);
      // One log group per function (ten), each /aws/lambda/<functionName>.
      const groups = template.findResources('AWS::Logs::LogGroup');
      const lambdaGroups = Object.values(groups).filter((g) => {
        const name = joinText(
          (g as { Properties?: { LogGroupName?: unknown } }).Properties?.LogGroupName,
        );
        return name.startsWith(`/aws/lambda/SimTJ-${prefixWord(env)}-`);
      });
      expect(lambdaGroups.length).toBe(10);
      for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
        const logging = (fn as { Properties: { LoggingConfig?: { LogFormat?: string } } })
          .Properties.LoggingConfig;
        expect(logging?.LogFormat).toBe('JSON');
      }
    },
  );

  it.each(ENVS)(
    'scopes run-finalizer to run outputs/inputs reads and the run-topic publish in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      const roleId = roleLogicalIdByName(template, `${cfg.envPrefix}run-finalizer-role`);
      const statements = statementsForRole(template, required(roleId, 'no run-finalizer role'));
      const gets = statements.filter((s) => actionsOf(s).includes('s3:GetObject'));
      const getText = gets.flatMap(resourceTexts).join(' ');
      expect(getText).toContain('runs/*/outputs/*');
      expect(getText).toContain('runs/*/inputs/*');
      // IR-042: the signal tlsId cross-check reads exactly one network revision key.
      const geometry = only(
        gets.filter((s) => resourceTexts(s).some((r) => r.includes('network-geometry.json'))),
      );
      expect(resourceTexts(geometry)).toHaveLength(1);
      expect(resourceTexts(geometry).join(' ')).toContain('revisions/*/network-geometry.json');
      const publish = only(statements.filter((s) => actionsOf(s).includes('iot:Publish')));
      expect(resourceTexts(publish).join(' ')).toContain(
        `topic/simtj/${lowerWord(env)}/projects/*/runs/*`,
      );
      // run-finalizer updates the Simulations_Table, never a Scan.
      const allActions = statements.flatMap(actionsOf);
      expect(allActions).toContain('dynamodb:UpdateItem');
      expect(allActions).not.toContain('dynamodb:Scan');
    },
  );

  it.each(ENVS)(
    'gives run-create and the demand-build task role ConditionCheckItem on the Projects_Table with LeadingKeys PROJECT#* (3.15, SR-13) in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);

      const runCreateRole = roleLogicalIdByName(template, `${cfg.envPrefix}run-create-role`);
      const runCreateStmts = statementsForRole(
        template,
        required(runCreateRole, 'no run-create role'),
      );
      const cc = only(
        runCreateStmts.filter((s) => actionsOf(s).includes('dynamodb:ConditionCheckItem')),
      );
      // ConditionCheckItem is scoped to the Projects_Table base item — a single
      // resource, never an index path — and carries the leading-key condition.
      expect(resourceTexts(cc)).toHaveLength(1);
      expect(resourceTexts(cc).join(' ')).not.toContain('index/');
      const leadingKeys = cc.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
      expect(leadingKeys).toEqual(['PROJECT#*']);

      const roles = template.findResources('AWS::IAM::Role');
      const demandTaskRole = Object.entries(roles).find(
        ([, r]) =>
          (r as { Properties?: { Description?: string } }).Properties?.Description ===
          `SimTJ ${lowerWord(env)} demand-build task role`,
      )?.[0];
      const demandStmts = statementsForRole(
        template,
        required(demandTaskRole, 'no demand-build task role'),
      );
      const demandCc = only(
        demandStmts.filter((s) => actionsOf(s).includes('dynamodb:ConditionCheckItem')),
      );
      expect(demandCc.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']).toEqual([
        'PROJECT#*',
      ]);
    },
  );

  // ---- State machines (11.1–11.5, 11.10, 4.3–4.5, 3.6, 5.7) ----------------

  it.each(ENVS)(
    'creates three STANDARD state machines named Run/NetworkPrep/DemandBuild in %s',
    (env) => {
      const template = templateFor(env);
      template.resourceCountIs('AWS::StepFunctions::StateMachine', 3);
      const names = Object.values(template.findResources('AWS::StepFunctions::StateMachine'))
        .map((m) => (m as { Properties: { StateMachineName: string } }).Properties.StateMachineName)
        .sort();
      expect(names).toEqual(
        [
          `SimTJ-${prefixWord(env)}-Run`,
          `SimTJ-${prefixWord(env)}-NetworkPrep`,
          `SimTJ-${prefixWord(env)}-DemandBuild`,
        ].sort(),
      );
      for (const machine of Object.values(
        template.findResources('AWS::StepFunctions::StateMachine'),
      )) {
        expect(
          (machine as { Properties: { StateMachineType: string } }).Properties.StateMachineType,
        ).toBe('STANDARD');
      }
    },
  );

  it.each(ENVS)(
    'configures ERROR vended logging without execution data to /aws/vendedlogs/states/<name> in %s',
    (env) => {
      const template = templateFor(env);
      for (const name of ['Run', 'NetworkPrep', 'DemandBuild']) {
        const full = `SimTJ-${prefixWord(env)}-${name}`;
        template.hasResourceProperties('AWS::Logs::LogGroup', {
          LogGroupName: `/aws/vendedlogs/states/${full}`,
        });
      }
      for (const machine of Object.values(
        template.findResources('AWS::StepFunctions::StateMachine'),
      )) {
        const logging = (
          machine as {
            Properties: {
              LoggingConfiguration?: { Level?: string; IncludeExecutionData?: boolean };
            };
          }
        ).Properties.LoggingConfiguration;
        expect(logging?.Level).toBe('ERROR');
        expect(logging?.IncludeExecutionData).toBe(false);
      }
    },
  );

  it.each(ENVS)('uses ecs:runTask.sync for the task steps in every machine in %s', (env) => {
    const template = templateFor(env);
    for (const name of ['Run', 'NetworkPrep', 'DemandBuild']) {
      const def = machineDefinition(template, `SimTJ-${prefixWord(env)}-${name}`);
      const resources = Object.values(def.States).map((s) => (s as { Resource?: string }).Resource);
      expect(resources).toContain('arn:aws:states:::ecs:runTask.sync');
    }
  });

  it.each(ENVS)(
    'catches States.ALL to the failure handler on every pipeline Task/Lambda step of the run machine (4.3) in %s',
    (env) => {
      const def = machineDefinition(templateFor(env), `SimTJ-${prefixWord(env)}-Run`);
      // The pipeline steps (validator, task, finalizer) each catch States.ALL to
      // the FailureHandler; the terminal FailureHandler itself transitions
      // straight to Failed and carries no Catch (catching its own failure would
      // loop).
      for (const name of ['RunValidator', 'SumoTask', 'RunFinalizer']) {
        const s = def.States[name] as {
          Catch?: Array<{ ErrorEquals?: string[]; Next?: string }>;
        };
        const catchAll = (s.Catch ?? []).find((c) => (c.ErrorEquals ?? []).includes('States.ALL'));
        expect(catchAll, `state ${name} missing Catch States.ALL`).toBeDefined();
        expect(catchAll?.Next).toBe('FailureHandler');
      }
      // The failure handler is a Task with no Catch (it leads to Fail).
      const handler = def.States['FailureHandler'] as {
        Type?: string;
        Catch?: unknown;
        Next?: string;
      };
      expect(handler.Type).toBe('Task');
      expect(handler.Catch).toBeUndefined();
      expect(handler.Next).toBe('Failed');
    },
  );

  it.each(ENVS)(
    'fixes the run SUMO container environment to exactly the five keys with PropagateTags TASK_DEFINITION (4.4) in %s',
    (env) => {
      const def = machineDefinition(templateFor(env), `SimTJ-${prefixWord(env)}-Run`);
      const sumoTask = def.States['SumoTask'] as {
        Parameters: {
          PropagateTags?: string;
          Overrides: { ContainerOverrides: Array<{ Environment: Array<{ Name: string }> }> };
          Tags?: Array<{ Key: string }>;
        };
      };
      const overrides = required(
        sumoTask.Parameters.Overrides.ContainerOverrides[0],
        'no container override',
      );
      const names = overrides.Environment.map((e) => e.Name).sort();
      expect(names).toEqual(
        [
          'CORRELATION_ID',
          'MAX_RUNTIME_SECONDS',
          'OUTPUT_PREFIX',
          'RUN_ID',
          'RUN_INPUT_MANIFEST_KEY',
        ].sort(),
      );
      expect(sumoTask.Parameters.PropagateTags).toBe('TASK_DEFINITION');
      expect((sumoTask.Parameters.Tags ?? []).map((t) => t.Key).sort()).toEqual([
        'simtj:correlationId',
        'simtj:runId',
      ]);
    },
  );

  it.each(ENVS)(
    'amends the run machine with the SL-4 Choice, ResultSelectors, TaskFailed catch and retry policy (SR-01) in %s',
    (env) => {
      const def = machineDefinition(templateFor(env), `SimTJ-${prefixWord(env)}-Run`);
      const state = (name: string): Record<string, unknown> =>
        required(def.States[name] as Record<string, unknown> | undefined, `no state ${name}`);
      // Choice after RunValidator reads $.validation.status.
      expect(state('RunValidator')['Next']).toBe('IsQueued');
      expect(state('RunValidator')['ResultPath']).toBe('$.validation');
      expect(state('RunValidator')['ResultSelector']).toEqual({
        'status.$': '$.Payload.validation.status',
      });
      expect(state('IsQueued')['Type']).toBe('Choice');
      expect(state('IsQueued')['Choices']).toEqual([
        { Variable: '$.validation.status', StringEquals: 'QUEUED', Next: 'SumoTask' },
      ]);
      expect(state('IsQueued')['Default']).toBe('Done');
      // The handlers parse the whole state input, not a hand-picked subset.
      for (const name of ['RunValidator', 'RunFinalizer', 'FailureHandler']) {
        expect((state(name)['Parameters'] as Record<string, unknown>)['Payload.$'], name).toBe('$');
      }
      // ResultSelector keys the finalizer reads.
      expect(state('SumoTask')['ResultSelector']).toEqual({
        'exitCode.$': '$.Containers[0].ExitCode',
        'startedAt.$': '$.StartedAt',
        'stoppedAt.$': '$.StoppedAt',
        'stoppedReason.$': '$.StoppedReason',
        'taskArn.$': '$.TaskArn',
        'cpu.$': '$.Cpu',
        'memory.$': '$.Memory',
      });
      expect(state('SumoTask')['ResultPath']).toBe('$.task');
      // States.TaskFailed goes to the finalizer with ResultPath $.taskFailure,
      // States.ALL (including States.Timeout) goes to the failure handler.
      expect(state('SumoTask')['Catch']).toEqual([
        { ErrorEquals: ['States.TaskFailed'], ResultPath: '$.taskFailure', Next: 'RunFinalizer' },
        { ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'FailureHandler' },
      ]);
      // 6.2: the task is retried only for ECS.AmazonECSException, twice.
      expect(state('SumoTask')['Retry']).toEqual([
        {
          ErrorEquals: ['ECS.AmazonECSException'],
          IntervalSeconds: 5,
          MaxAttempts: 2,
          BackoffRate: 2,
        },
      ]);
      // 6.1: the three Lambda steps retry the three transient Lambda errors.
      for (const name of ['RunValidator', 'RunFinalizer', 'FailureHandler']) {
        expect(state(name)['Retry'], name).toEqual([
          {
            ErrorEquals: [
              'Lambda.ServiceException',
              'Lambda.TooManyRequestsException',
              'Lambda.SdkClientException',
            ],
            IntervalSeconds: 2,
            MaxAttempts: 3,
            BackoffRate: 2,
          },
        ]);
      }
      expect(state('FailureHandler')['Catch']).toBeUndefined();
      // Comment tags that findValidationBypass reads.
      expect(state('RunValidator')['Comment']).toBe('simtj:writes=VALIDATING,QUEUED,FAILED');
      expect(state('RunFinalizer')['Comment']).toBe('simtj:writes=FINALIZING,SUCCEEDED,FAILED');
      expect(state('FailureHandler')['Comment']).toBe('simtj:writes=FAILED,CANCELLED');
    },
  );
  it.each(ENVS)(
    'makes RunFinalizer the only SUCCEEDED writer and leaves no bypass path (4.5, 11.4) in %s',
    (env) => {
      const def = machineDefinition(templateFor(env), `SimTJ-${prefixWord(env)}-Run`);
      const states = readAslStates(def);
      // RunFinalizer is the only state whose writes include SUCCEEDED.
      const succeededWriters = states
        .filter((s) => s.writes.includes('SUCCEEDED'))
        .map((s) => s.name);
      expect(succeededWriters).toEqual(['RunFinalizer']);
      // No path from the start reaches a SUCCEEDED write without the finalizer.
      expect(findValidationBypass(states, def.StartAt, 'RunFinalizer')).toBeNull();
    },
  );

  it.each(ENVS)(
    'a test-only edge from SumoTask directly to a SUCCEEDED writer is detected as a bypass in %s',
    (env) => {
      const def = machineDefinition(templateFor(env), `SimTJ-${prefixWord(env)}-Run`);
      // Add a test-only state that writes SUCCEEDED, and route SumoTask to it,
      // skipping RunFinalizer. findValidationBypass must now find a path.
      const tampered: AslDefinition = {
        States: {
          ...def.States,
          SumoTask: {
            ...(def.States['SumoTask'] as object),
            Next: 'SneakySuccess',
          },
          SneakySuccess: { Comment: 'simtj:writes=SUCCEEDED', End: true },
        },
      };
      const bypass = findValidationBypass(readAslStates(tampered), def.StartAt, 'RunFinalizer');
      expect(bypass).not.toBeNull();
      expect(bypass).toContain('SneakySuccess');
    },
  );

  it.each(ENVS)(
    'sets the per-env run machine timeout to runTaskTimeoutSeconds + 600 (5.7) in %s',
    (env) => {
      const cfg = configFor(env);
      const def = machineDefinition(templateFor(env), `SimTJ-${prefixWord(env)}-Run`);
      expect(def.TimeoutSeconds).toBe(cfg.compute.runTaskTimeoutSeconds + 600);
      // The SUMO task step's own timeout is runTaskTimeoutSeconds.
      const sumoTask = def.States['SumoTask'] as { TimeoutSeconds?: number };
      expect(sumoTask.TimeoutSeconds).toBe(cfg.compute.runTaskTimeoutSeconds);
    },
  );

  it.each(ENVS)(
    'sizes run-finalizer above the route cap and keeps the machine timeout consistent in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      const fns = Object.values(template.findResources('AWS::Lambda::Function')).map(
        (f) =>
          (f as { Properties: { FunctionName?: string; MemorySize?: number; Timeout: number } })
            .Properties,
      );
      const byName = (id: string) =>
        fns.find((f) => f.FunctionName === `SimTJ-${prefixWord(env)}-${id}`);
      const finalizer = byName('run-finalizer');
      expect(finalizer?.MemorySize).toBe(2048);
      expect(finalizer?.Timeout).toBeGreaterThan(29);
      // Route-capable lifecycle functions stay within the API Gateway cap.
      for (const id of [
        'run-create',
        'run-read',
        'run-cancel',
        'run-validator',
        'run-reconciler',
      ]) {
        expect(byName(id)?.Timeout).toBeLessThanOrEqual(29);
      }

      const def = machineDefinition(template, `SimTJ-${prefixWord(env)}-Run`);
      const finState = def.States['RunFinalizer'] as { TimeoutSeconds?: number };
      const failState = def.States['FailureHandler'] as { TimeoutSeconds?: number };
      // Lambda timeout < state timeout.
      expect(finState.TimeoutSeconds).toBeGreaterThan(finalizer?.Timeout ?? Infinity);
      expect(failState.TimeoutSeconds).toBeGreaterThan(
        byName('run-failure-handler')?.Timeout ?? Infinity,
      );
      // The machine still covers the SUMO task, validator and a finalize + failure-handler tail.
      const sumoTimeout = cfg.compute.runTaskTimeoutSeconds;
      expect(def.TimeoutSeconds).toBeGreaterThanOrEqual(
        sumoTimeout + 29 + (finState.TimeoutSeconds ?? 0) + (failState.TimeoutSeconds ?? 0),
      );
    },
  );

  it.each(ENVS)('sets the job machine timeouts to their limit + 300 (5.7) in %s', (env) => {
    const cfg = configFor(env);
    const template = templateFor(env);
    const prep = machineDefinition(template, `SimTJ-${prefixWord(env)}-NetworkPrep`);
    expect(prep.TimeoutSeconds).toBe(cfg.limits.maxPreparationSeconds + 300);
    const demand = machineDefinition(template, `SimTJ-${prefixWord(env)}-DemandBuild`);
    expect(demand.TimeoutSeconds).toBe(cfg.limits.maxDemandBuildSeconds + 300);
  });

  // ---- Run state-machine role scopes (3.6) ---------------------------------

  it.each(ENVS)(
    'grants the run machine ecs:RunTask on the sumo family with the ecs:cluster ArnEquals condition in %s',
    (env) => {
      const template = templateFor(env);
      const statements = runMachineStatements(template, env);
      const runTask = only(statements.filter((s) => actionsOf(s).includes('ecs:RunTask')));
      expect(resourceTexts(runTask).join(' ')).toContain(
        `task-definition/simtj-${lowerWord(env)}-sumo:`,
      );
      const cluster = runTask.Condition?.['ArnEquals']?.['ecs:cluster'];
      expect(joinText(cluster)).toContain(`cluster/SimTJ-${prefixWord(env)}-Sim`);
    },
  );

  it.each(ENVS)(
    'grants the run machine iam:PassRole on exactly the sumo task and execution roles in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      const statements = runMachineStatements(template, env);
      const passRole = only(statements.filter((s) => actionsOf(s).includes('iam:PassRole')));
      const text = resourceTexts(passRole).join(' ');
      expect(text).toContain(`role/${cfg.envPrefix}sumo-task-role`);
      expect(text).toContain(`role/${cfg.envPrefix}sumo-execution-role`);
      // Not the prep/demand roles.
      expect(text).not.toContain('network-prep-task-role');
      expect(text).not.toContain('demand-build-task-role');
      expect(passRole.Condition?.['StringEquals']?.['iam:PassedToService']).toBe(
        'ecs-tasks.amazonaws.com',
      );
    },
  );

  // Every role a state machine may pass must exist under that exact name, and
  // the task definition must use it. With CloudFormation-generated job role
  // names the grant matched nothing and every RunTask failed with AccessDenied.
  it.each(ENVS)(
    'names each job task/execution role as the PassRole grant expects, and the task definition uses it, in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      for (const [job, machine] of [
        ['sumo', 'run'],
        ['network-prep', 'networkPrep'],
        ['demand-build', 'demandBuild'],
      ] as const) {
        const statements = statementsForRole(
          template,
          machineRoleLogicalId(template, env, machine),
        );
        const passRole = only(statements.filter((s) => actionsOf(s).includes('iam:PassRole')));
        const taskDef = taskDefByFamily(template, `${cfg.lowerPrefix}${job}`);
        for (const kind of ['task', 'execution'] as const) {
          const roleName = `${cfg.envPrefix}${job}-${kind}-role`;
          expect(resourceTexts(passRole).join(' '), `${machine} grant`).toContain(
            `role/${roleName}`,
          );
          const logicalId = required(
            roleLogicalIdByName(template, roleName),
            `no role named ${roleName}`,
          );
          const arnProp = kind === 'task' ? 'TaskRoleArn' : 'ExecutionRoleArn';
          expect(JSON.stringify(taskDef[arnProp]), `${job} ${arnProp}`).toContain(`"${logicalId}"`);
        }
      }
    },
  );

  // A RunTask `.sync` machine needs PassRole on exactly the task definition's
  // task and execution roles, plus the managed-rule grants Step Functions uses
  // to wait for the task. Missing either fails the state with AccessDenied.
  it.each(ENVS)(
    'grants each job machine PassRole on exactly its task definition roles and the managed ECS event rule in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      for (const [job, machine] of [
        ['sumo', 'run'],
        ['network-prep', 'networkPrep'],
        ['demand-build', 'demandBuild'],
      ] as const) {
        const statements = statementsForRole(
          template,
          machineRoleLogicalId(template, env, machine),
        );
        const taskDef = taskDefByFamily(template, `${cfg.lowerPrefix}${job}`);
        const passRoles = statements.filter((s) => actionsOf(s).includes('iam:PassRole'));
        const passRole = only(passRoles);
        expect(passRole.Effect, machine).toBe('Allow');
        expect(actionsOf(passRole), machine).toEqual(['iam:PassRole']);
        expect(passRole.Condition?.['StringEquals']?.['iam:PassedToService'], machine).toBe(
          'ecs-tasks.amazonaws.com',
        );
        const granted = resourceTexts(passRole)
          .map((r) => r.replace(/^arn:.*?:iam::[^:]*:/, ''))
          .sort();
        const expected = [
          `role/${cfg.envPrefix}${job}-task-role`,
          `role/${cfg.envPrefix}${job}-execution-role`,
        ].sort();
        expect(granted, `${machine} PassRole resources`).toEqual(expected);
        // The task definition references those same two roles.
        for (const [prop, name] of [
          ['TaskRoleArn', `${cfg.envPrefix}${job}-task-role`],
          ['ExecutionRoleArn', `${cfg.envPrefix}${job}-execution-role`],
        ] as const) {
          const logicalId = required(roleLogicalIdByName(template, name), `no role ${name}`);
          expect(JSON.stringify(taskDef[prop]), `${job} ${prop}`).toContain(`"${logicalId}"`);
        }
        const events = only(statements.filter((s) => actionsOf(s).includes('events:PutTargets')));
        expect(actionsOf(events).sort(), machine).toEqual([
          'events:DescribeRule',
          'events:PutRule',
          'events:PutTargets',
        ]);
        expect(resourceTexts(events).join(' '), machine).toContain(
          'rule/StepFunctionsGetEventsForECSTaskRule',
        );
        const stop = only(statements.filter((s) => actionsOf(s).includes('ecs:StopTask')));
        expect(actionsOf(stop).sort(), machine).toEqual(['ecs:DescribeTasks', 'ecs:StopTask']);
        const run = only(statements.filter((s) => actionsOf(s).includes('ecs:RunTask')));
        expect(resourceTexts(run).join(' '), machine).toContain(
          `task-definition/${cfg.lowerPrefix}${job}:`,
        );
      }
    },
  );
  // The failure handler finds the item by `jobId`; without it the Catch
  // payload was rejected as INVALID_PAYLOAD and the item stayed PENDING.
  it.each(ENVS)('passes projectId, jobId and error to the job failure handler in %s', (env) => {
    const template = templateFor(env);
    for (const name of ['NetworkPrep', 'DemandBuild']) {
      const def = machineDefinition(template, `SimTJ-${prefixWord(env)}-${name}`);
      const payload = (
        def.States['JobFailed'] as { Parameters: { Payload: Record<string, string> } }
      ).Parameters.Payload;
      expect(payload['projectId.$'], name).toBe('$.projectId');
      expect(payload['jobId.$'], name).toBe('$.jobId');
      expect(payload['error.$'], name).toBe('$.error');
    }
  });

  // D-15 (IR-037): the default demand trigger runs after PrepTask; any failure of it ends in Done.
  it.each(ENVS)('chains PrepTask to a bounded, non-failing default demand trigger in %s', (env) => {
    const template = templateFor(env);
    type State = {
      Next?: string;
      Catch?: { ErrorEquals: string[]; Next: string }[];
      Retry?: { MaxAttempts: number }[];
      Parameters?: { Payload: Record<string, string> };
    };
    const prep = machineDefinition(template, `SimTJ-${prefixWord(env)}-NetworkPrep`);
    const states = prep.States as Record<string, State>;
    const task = required(states['PrepTask'], 'PrepTask');
    expect(task.Next).toBe('DefaultDemandTrigger');
    expect(task.Catch?.[0]?.Next).toBe('JobFailed');
    const trigger = required(states['DefaultDemandTrigger'], 'DefaultDemandTrigger');
    expect(trigger.Parameters?.Payload).toEqual({
      'projectId.$': '$.projectId',
      'jobId.$': '$.jobId',
      'correlationId.$': '$.correlationId',
    });
    expect(trigger.Next).toBe('Done');
    expect(trigger.Catch).toEqual([
      { ErrorEquals: ['States.ALL'], ResultPath: null, Next: 'Done' },
    ]);
    expect(trigger.Retry?.[0]?.MaxAttempts).toBe(3);
    // The demand machine has no trigger.
    const demand = machineDefinition(template, `SimTJ-${prefixWord(env)}-DemandBuild`);
    expect(Object.keys(demand.States)).not.toContain('DefaultDemandTrigger');
    const fn = Object.values(
      template.findResources('AWS::Lambda::Function', {
        Properties: { FunctionName: `SimTJ-${prefixWord(env)}-default-demand-trigger` },
      }),
    )[0];
    const vars = (fn?.Properties as { Environment: { Variables: Record<string, unknown> } })
      .Environment.Variables;
    expect(Object.keys(vars).sort()).toEqual(
      [
        'ARTIFACT_BUCKET',
        'DEMAND_BUILD_STATE_MACHINE_ARN',
        'PROJECTS_TABLE',
        'PROJECT_ITEMS_INDEX_NAME',
        'SIMULATIONS_TABLE',
      ].sort(),
    );
  });
  it.each(ENVS)(
    'grants the run machine lambda:InvokeFunction on exactly the run lifecycle functions in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      const statements = runMachineStatements(template, env);
      const invoke = only(statements.filter((s) => actionsOf(s).includes('lambda:InvokeFunction')));
      const text = resourceTexts(invoke).join(' ');
      for (const id of ['run-validator', 'run-finalizer', 'run-failure-handler']) {
        expect(text).toContain(`function:${cfg.envPrefix}${id}`);
      }
      // The run machine does not invoke run-create / run-read / run-cancel.
      expect(text).not.toContain(`function:${cfg.envPrefix}run-create`);
    },
  );

  // ---- Reconciler EventBridge rule (11.x) ----------------------------------

  it.each(ENVS)(
    'creates one EventBridge rule targeting run-reconciler with the invoke permission in %s',
    (env) => {
      const template = templateFor(env);
      template.resourceCountIs('AWS::Events::Rule', 1);
      const rule = only(Object.values(template.findResources('AWS::Events::Rule')));
      const props = (
        rule as {
          Properties: {
            EventPattern?: Record<string, unknown>;
            Targets?: Array<{ Arn?: unknown }>;
          };
        }
      ).Properties;
      // The rule fires on the run machine's terminal execution statuses.
      const pattern = props.EventPattern as { detail?: { status?: string[] } };
      expect(pattern.detail?.status).toEqual(['FAILED', 'TIMED_OUT', 'ABORTED']);
      // It has exactly one target.
      const reconcilerId = functionLogicalIdByName(
        template,
        `SimTJ-${prefixWord(env)}-run-reconciler`,
      );
      expect(props.Targets ?? []).toHaveLength(1);
      // An invoke permission exists for events.amazonaws.com on run-reconciler.
      const permissions = template.findResources('AWS::Lambda::Permission');
      const hasInvoke = Object.values(permissions).some((p) => {
        const pp = (
          p as { Properties: { Action?: string; Principal?: string; FunctionName?: unknown } }
        ).Properties;
        return (
          pp.Action === 'lambda:InvokeFunction' &&
          pp.Principal === 'events.amazonaws.com' &&
          (joinText(pp.FunctionName).includes('run-reconciler') ||
            (typeof pp.FunctionName === 'object' &&
              JSON.stringify(pp.FunctionName).includes(reconcilerId)))
        );
      });
      expect(hasInvoke).toBe(true);
    },
  );

  it.each(ENVS)('gives the reconciler rule a dead-letter queue in %s', (env) => {
    const template = templateFor(env);
    const rule = only(Object.values(template.findResources('AWS::Events::Rule')));
    const target = required(
      (rule as { Properties: { Targets: Array<{ DeadLetterConfig?: unknown }> } }).Properties
        .Targets[0],
      'no rule target',
    );
    expect(target.DeadLetterConfig).toBeDefined();
  });

  // ---- ECS environment overrides must be strings ----------------------------

  it.each(ENVS)('passes only string ECS Environment overrides in %s', (env) => {
    // ECS rejects non-string Values. These paths are known to carry strings
    // (ids, S3 keys); anything else must go through States.Format.
    const stringPaths = new Set([
      '$.runId',
      '$.correlationId',
      '$.runInputManifestKey',
      '$.outputPrefix',
      '$.projectId',
      '$.jobId',
      '$.inputKey',
    ]);
    const template = templateFor(env);
    const machines = Object.values(template.findResources('AWS::StepFunctions::StateMachine'));
    const seen = new Map<string, string>();
    for (const machine of machines) {
      const props = (machine as { Properties: { DefinitionString?: unknown } }).Properties;
      const def = JSON.parse(joinText(props.DefinitionString)) as {
        States: Record<string, { Parameters?: Record<string, unknown> }>;
      };
      for (const state of Object.values(def.States)) {
        const overrides = (
          state.Parameters?.['Overrides'] as
            | { ContainerOverrides?: Array<{ Environment?: Array<Record<string, string>> }> }
            | undefined
        )?.ContainerOverrides;
        for (const override of overrides ?? []) {
          for (const entry of override.Environment ?? []) {
            expect(entry['Value'], `${entry['Name'] ?? ''} must not be a literal`).toBeUndefined();
            const expr = entry['Value.$'];
            expect(expr, `${entry['Name'] ?? ''} needs Value.$`).toBeDefined();
            const ok = stringPaths.has(expr ?? '') || (expr ?? '').startsWith('States.Format(');
            expect(ok, `${entry['Name'] ?? ''}: ${expr ?? ''} is not a known string source`).toBe(
              true,
            );
            seen.set(entry['Name'] ?? '', expr ?? '');
          }
        }
      }
    }
    expect(seen.get('MAX_RUNTIME_SECONDS')).toBe("States.Format('{}', $.maxRuntimeSeconds)");
    expect(seen.size).toBeGreaterThanOrEqual(8);
  });

  // ---- Exposed references for downstream wiring ----------------------------

  it('exposes the jobs, cluster, functions, machines and resolved ARN names', () => {
    const stack = simulationStack('dev');
    expect(stack.jobs.sumo).toBeDefined();
    expect(stack.jobs.networkPrep).toBeDefined();
    expect(stack.jobs.demandBuild).toBeDefined();
    expect(stack.cluster).toBeDefined();
    expect(stack.runFunctions).toHaveLength(7);
    expect(stack.functions).toHaveLength(10);
    expect(stack.runStateMachine).toBeDefined();
    expect(stack.networkPrepStateMachine).toBeDefined();
    expect(stack.demandBuildStateMachine).toBeDefined();
    expect(stack.arnResourceNames.simClusterName).toBe('SimTJ-Dev-Sim');
    expect(stack.arnResourceNames.taskDefinitionFamily('sumo')).toBe('simtj-dev-sumo');
    expect(stack.arnResourceNames.ecrRepoName('sumo')).toBe('simtj-dev-sumo-runner');
  });

  // ---- Config rejection (5.8) ----------------------------------------------

  it('rejects synth with sumoCpu 8192 as SIMTJ_CONFIG_INVALID: sumoCpu', () => {
    expect(() => configFor('dev', { sumoCpu: 8192 })).toThrow('SIMTJ_CONFIG_INVALID: sumoCpu');
  });
});
