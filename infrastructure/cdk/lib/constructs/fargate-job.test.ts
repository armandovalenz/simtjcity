// Full construct unit tests for FargateJob (task 7.7).
//
// FargateJob encapsulates, for one job id (sumo | network-prep | demand-build):
//   - a FargateTaskDefinition with LINUX / ARM64 runtime platform;
//   - CPU and memory from InfraConfig.compute (sumo pair vs prep pair);
//   - the container image referenced by immutable digest (<repo>@<digest>, or
//     <repo>@UNSET before an image is pushed);
//   - one task role and one execution role (3.1), their data statements rendered
//     from PERMISSIONS;
//   - an own log group with Environment retention (30 dev / 90 demo);
//   - the optional container command override.

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import {
  type ArnContext,
  type ContextReader,
  type InfraConfig,
  loadConfig,
  PERMISSIONS,
  type RoleId,
  toPolicyStatements,
} from '../index.js';
import { SimtjStack } from './simtj-stack.js';
import { FargateJob } from './fargate-job.js';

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

function configFor(env: 'dev' | 'demo'): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

/** A trivial concrete SimtjStack so the construct lives in a resolvable env. */
class TestStack extends SimtjStack {}

/** An ArnContext good enough to render the Fargate roles' statements in tests. */
function arnContext(config: InfraConfig): ArnContext {
  return {
    partition: 'aws',
    region: config.region,
    account: '123456789012',
    env: config.env,
    names: {
      artifactBucket: `${config.lowerPrefix}artifacts`,
      projectsTable: `${config.envPrefix}Projects`,
      simulationsTable: `${config.envPrefix}Simulations`,
      userPoolId: 'us-west-2_abc123',
      functionName: (id) => `${config.envPrefix}${id}`,
      roleName: (id) => `${config.envPrefix}${id}`,
      stateMachineName: (name) => `${config.envPrefix}${name}`,
      agentRuntimeId: (agent) => `simtj_${config.env}_${agent}`,
      ecrRepoName: (repo) => `${config.lowerPrefix}${repo}`,
      taskDefinitionFamily: (job) => `${config.lowerPrefix}${job}`,
      simClusterName: `${config.envPrefix}Sim`,
      ownLogGroupArn: 'arn:aws:logs:us-west-2:123456789012:log-group:/ecs/simtj-dev-job:*',
      bedrockModelArns: ['arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude'],
      helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
      helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    },
  };
}

/** Statements for one RoleId from the real PERMISSIONS table. */
function statementsFor(role: RoleId, config: InfraConfig) {
  const entries = PERMISSIONS.filter((e) => e.component === role);
  return toPolicyStatements(entries, arnContext(config));
}

function simulationStack(config: InfraConfig, name = 'SimTJ-Dev-Simulation'): TestStack {
  return new TestStack(new App(), name as `SimTJ-${string}`, {
    config,
    ownerSpec: 'simulation-lifecycle',
  });
}

describe('FargateJob', () => {
  it('builds an ARM64/LINUX task definition with the digest-pinned image and two roles', () => {
    const config = configFor('dev');
    const stack = simulationStack(config);
    const repo = new ecr.Repository(stack, 'SumoRepo', { repositoryName: 'simtj-dev-sumo-runner' });

    const job = new FargateJob(stack, 'Sumo', {
      config,
      job: 'sumo',
      repository: repo,
      imageDigest: `sha256:${'a'.repeat(64)}`,
      taskStatements: statementsFor('sumo-task', config),
      executionStatements: statementsFor('sumo-execution', config),
    });

    expect(job.taskRole).toBeDefined();
    expect(job.executionRole).toBeDefined();
    expect(job.taskRole).not.toBe(job.executionRole);

    const template = Template.fromStack(stack);

    // One task definition; exactly one log group for the job.
    template.resourceCountIs('AWS::ECS::TaskDefinition', 1);

    // ARM64 / LINUX runtime platform, with the sumo CPU/memory pair from config.
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      RequiresCompatibilities: ['FARGATE'],
      Cpu: String(config.compute.sumoCpu),
      Memory: String(config.compute.sumoMemoryMiB),
      RuntimePlatform: { CpuArchitecture: 'ARM64', OperatingSystemFamily: 'LINUX' },
      Family: 'simtj-dev-sumo',
    });

    // Two roles, both assumable by ECS tasks (task + execution).
    const roles = template.findResources('AWS::IAM::Role');
    const ecsTaskRoles = Object.values(roles).filter((r) => {
      const props = r.Properties as {
        AssumeRolePolicyDocument?: { Statement?: { Principal?: { Service?: string } }[] };
      };
      const stmts = props.AssumeRolePolicyDocument?.Statement ?? [];
      return stmts.some((s) => s.Principal?.Service === 'ecs-tasks.amazonaws.com');
    });
    expect(ecsTaskRoles.length).toBe(2);

    // The image reference is the digest form <repo>@sha256:..., not a tag.
    const defs = JSON.stringify(template.findResources('AWS::ECS::TaskDefinition'));
    expect(defs).toContain(`@sha256:${'a'.repeat(64)}`);

    // The own log group exists with dev (30-day) retention, named /ecs/<prefix><job>.
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/ecs/simtj-dev-sumo',
      RetentionInDays: 30,
    });
  });

  it('renders the execution role with ECR pull on its repository only', () => {
    const config = configFor('dev');
    const stack = simulationStack(config);
    const repo = new ecr.Repository(stack, 'SumoRepo', { repositoryName: 'simtj-dev-sumo-runner' });

    new FargateJob(stack, 'Sumo', {
      config,
      job: 'sumo',
      repository: repo,
      imageDigest: `sha256:${'a'.repeat(64)}`,
      taskStatements: statementsFor('sumo-task', config),
      executionStatements: statementsFor('sumo-execution', config),
    });

    const template = Template.fromStack(stack);
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    // ECR pull actions (from the sumo-execution PERMISSIONS entry).
    expect(policies).toContain('ecr:BatchGetImage');
    expect(policies).toContain('ecr:GetDownloadUrlForLayer');
    // The execution role never gets a blanket s3:* or a Scan; it is pull-only.
    expect(policies).not.toContain('"Action":"*"');
    expect(policies).not.toContain('dynamodb:Scan');
  });

  it('uses the preparation CPU/memory pair, the @UNSET placeholder and a command override', () => {
    const config = configFor('dev');
    const stack = simulationStack(config);
    const repo = new ecr.Repository(stack, 'SumoRepo', { repositoryName: 'simtj-dev-sumo-runner' });

    const job = new FargateJob(stack, 'NetworkPrep', {
      config,
      job: 'network-prep',
      repository: repo,
      imageDigest: 'UNSET',
      taskStatements: statementsFor('network-prep-task', config),
      executionStatements: statementsFor('network-prep-execution', config),
      command: ['prepare-network'],
    });

    expect(job.container).toBeDefined();

    const template = Template.fromStack(stack);

    // network-prep uses the preparation CPU/memory pair, not the sumo pair.
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      Cpu: String(config.compute.prepCpu),
      Memory: String(config.compute.prepMemoryMiB),
      Family: 'simtj-dev-network-prep',
      ContainerDefinitions: Match.arrayWith([Match.objectLike({ Command: ['prepare-network'] })]),
    });

    const defs = JSON.stringify(template.findResources('AWS::ECS::TaskDefinition'));
    // UNSET joins with @, the design's image reference <repo>@UNSET.
    expect(defs).toContain('@UNSET');
  });

  it('retains the log group with 90-day retention in demo', () => {
    const config = configFor('demo');
    const stack = simulationStack(config, 'SimTJ-Demo-Simulation');
    const repo = new ecr.Repository(stack, 'SumoRepo', {
      repositoryName: 'simtj-demo-sumo-runner',
    });

    new FargateJob(stack, 'Sumo', {
      config,
      job: 'sumo',
      repository: repo,
      imageDigest: `sha256:${'b'.repeat(64)}`,
      taskStatements: statementsFor('sumo-task', config),
      executionStatements: statementsFor('sumo-execution', config),
    });

    const template = Template.fromStack(stack);
    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { LogGroupName: '/ecs/simtj-demo-sumo', RetentionInDays: 90 },
      DeletionPolicy: 'Retain',
    });
  });
});
