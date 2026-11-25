// Full construct unit tests for JobStateMachine (task 7.7). The whole-app ASL
// bypass scan is a later synth-scan task; these tests pin every design-fixed
// property of the construct against the synthesized template and the exposed
// ASL model:
//   - the Standard state-machine type (never Express);
//   - the hand-written role carrying the sanctioned vended-log-delivery actions
//     and the PERMISSIONS ecs:RunTask grant (no CDK auto-grant);
//   - vended ERROR logging, includeExecutionData false, to
//     /aws/vendedlogs/states/<name> with the Environment retention;
//   - the ecs:runTask.sync task resource in the synthesized definition;
//   - every task state carries a Catch States.ALL to the failure handler;
//   - conditional X-Ray tracing;
//   - the definition exposed for findValidationBypass, and the synth-time
//     validation-gate guard that rejects a definition with a path to SUCCEEDED
//     that skips validation.

import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import { findValidationBypass } from '../asl-check.js';
import {
  type ArnContext,
  type ContextReader,
  type InfraConfig,
  loadConfig,
  PERMISSIONS,
  type RoleId,
  toPolicyStatements,
} from '../index.js';
import cdkJson from '../../cdk.json' with { type: 'json' };
import { JobStateMachine } from './job-state-machine.js';
import { SimtjStack } from './simtj-stack.js';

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

function devConfig(): InfraConfig {
  return loadConfig(reader({ env: 'dev', region: 'us-west-2' }), {});
}

/** An ArnContext good enough to render the run-machine statements in tests. */
function arnContext(config: InfraConfig): ArnContext {
  return {
    partition: 'aws',
    region: config.region,
    account: '123456789012',
    env: config.env,
    names: {
      artifactBucket: 'simtj-dev-artifacts',
      projectsTable: 'SimTJ-Dev-Projects',
      simulationsTable: 'SimTJ-Dev-Simulations',
      userPoolId: 'us-west-2_abc123',
      functionName: (id) => `SimTJ-Dev-${id}`,
      roleName: (id) => `SimTJ-Dev-${id}`,
      stateMachineName: (name) => `SimTJ-Dev-${name}`,
      agentRuntimeId: (agent) => `simtj_dev_${agent}`,
      ecrRepoName: (repo) => `simtj-dev-${repo}`,
      taskDefinitionFamily: (job) => `simtj-dev-${job}`,
      simClusterName: 'SimTJ-Dev-Sim',
      ownLogGroupArn: 'arn:aws:logs:us-west-2:123456789012:log-group:/vendedlogs/states/run:*',
      bedrockModelArns: ['arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude'],
      helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
      helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    },
  };
}

function statementsFor(role: RoleId, config: InfraConfig) {
  const entries = PERMISSIONS.filter((e) => e.component === role);
  return toPolicyStatements(entries, arnContext(config));
}

/** A trivial concrete SimtjStack so the construct lives in a resolvable env. */
class TestStack extends SimtjStack {}

/**
 * The run-machine `States` shape (design "run machine definition"), reduced to
 * what the bypass check and the smoke test need: the validator and SUMO task
 * route to the finalizer, which is the only `SUCCEEDED` writer; every task/
 * Lambda step catches `States.ALL` to the failure handler.
 */
function runStates(): Record<string, unknown> {
  return {
    RunValidator: {
      Type: 'Task',
      Resource: 'arn:aws:states:::lambda:invoke',
      Comment: 'simtj:writes=VALIDATING',
      Next: 'SumoTask',
      Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'FailureHandler' }],
    },
    SumoTask: {
      Type: 'Task',
      Resource: 'arn:aws:states:::ecs:runTask.sync',
      Comment: 'simtj:writes=RUNNING',
      Next: 'RunFinalizer',
      Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'FailureHandler' }],
    },
    RunFinalizer: {
      Type: 'Task',
      Resource: 'arn:aws:states:::lambda:invoke',
      Comment: 'simtj:writes=FINALIZING SUCCEEDED',
      Next: 'Done',
      Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'FailureHandler' }],
    },
    Done: { Type: 'Succeed', Comment: 'simtj:writes=' },
    FailureHandler: {
      Type: 'Task',
      Resource: 'arn:aws:states:::lambda:invoke',
      Comment: 'simtj:writes=FAILED',
      Next: 'Failed',
    },
    Failed: { Type: 'Fail', Comment: 'simtj:writes=' },
  };
}

describe('JobStateMachine', () => {
  it('builds a Standard machine with a hand-written role and vended ERROR logging', () => {
    const config = devConfig();
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Simulation', {
      config,
      ownerSpec: 'simulation-lifecycle',
    });

    const machine = new JobStateMachine(stack, 'Run', {
      config,
      machine: 'run',
      stateMachineName: 'SimTJ-Dev-Run',
      roleStatements: statementsFor('run-machine', config),
      states: runStates(),
      startAt: 'RunValidator',
      machineTimeoutSeconds: config.compute.runTaskTimeoutSeconds + 600,
      validationState: 'RunFinalizer',
    });

    expect(machine.stateMachine).toBeDefined();
    // The synthesized definition is exposed and passes the bypass check.
    expect(findValidationBypass(machine.aslStates, 'RunValidator', 'RunFinalizer')).toBeNull();

    const template = Template.fromStack(stack);

    // Standard type, ERROR logging without execution data, machine timeout.
    template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      StateMachineName: 'SimTJ-Dev-Run',
      StateMachineType: 'STANDARD',
      LoggingConfiguration: {
        Level: 'ERROR',
        IncludeExecutionData: false,
      },
    });

    // The vended-log-delivery log group with dev (one-month) retention.
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/vendedlogs/states/SimTJ-Dev-Run',
      RetentionInDays: 30,
    });

    // The hand-written role is assumable by Step Functions and carries the
    // sanctioned vended-log-delivery actions (iam-exceptions), proving the
    // construct added them rather than CDK.
    const roles = template.findResources('AWS::IAM::Role');
    const sfnRole = Object.values(roles).find((r) => {
      const props = r.Properties as {
        AssumeRolePolicyDocument?: { Statement?: { Principal?: { Service?: string } }[] };
      };
      return (props.AssumeRolePolicyDocument?.Statement ?? []).some(
        (s) => s.Principal?.Service === 'states.amazonaws.com',
      );
    });
    expect(sfnRole).toBeDefined();

    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(policies).toContain('logs:CreateLogDelivery');
    // The ecs:RunTask grant comes from PERMISSIONS, not a CDK auto-grant.
    expect(policies).toContain('ecs:RunTask');

    // The synthesized ASL definition embeds the ecs:runTask.sync task resource
    // (the construct emits the raw ASL verbatim, so CDK adds no managed grants).
    const machines = template.findResources('AWS::StepFunctions::StateMachine');
    const definition = JSON.stringify(machines);
    expect(definition).toContain('arn:aws:states:::ecs:runTask.sync');
    // and the lambda:invoke task resource for the validator/finalizer steps.
    expect(definition).toContain('arn:aws:states:::lambda:invoke');
  });

  it('gives every task state a Catch States.ALL to the failure handler', () => {
    const config = devConfig();
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Simulation', {
      config,
      ownerSpec: 'simulation-lifecycle',
    });

    const machine = new JobStateMachine(stack, 'Run', {
      config,
      machine: 'run',
      stateMachineName: 'SimTJ-Dev-Run',
      roleStatements: statementsFor('run-machine', config),
      states: runStates(),
      startAt: 'RunValidator',
      machineTimeoutSeconds: config.compute.runTaskTimeoutSeconds + 600,
      validationState: 'RunFinalizer',
    });

    // Read the exact definition object the construct synthesized and assert
    // every Task state catches States.ALL to the failure handler with the
    // documented ResultPath (4.3). The Succeed/Fail terminals carry no Catch.
    const states = machine.definitionObject.States as Record<
      string,
      {
        Type?: string;
        Catch?: { ErrorEquals?: string[]; ResultPath?: string; Next?: string }[];
      }
    >;
    const taskStates = Object.entries(states).filter(
      ([name, s]) => s.Type === 'Task' && name !== 'FailureHandler',
    );
    expect(taskStates.length).toBeGreaterThan(0);
    for (const [, s] of taskStates) {
      const catchAll = (s.Catch ?? []).find((c) => (c.ErrorEquals ?? []).includes('States.ALL'));
      expect(catchAll).toBeDefined();
      expect(catchAll?.ResultPath).toBe('$.error');
      expect(catchAll?.Next).toBe('FailureHandler');
    }
  });

  it('enables X-Ray tracing on the state machine when observability.tracing is on', () => {
    const config = loadConfig(reader({ env: 'dev', region: 'us-west-2', tracing: true }), {});
    expect(config.observability.tracing).toBe(true);
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Simulation', {
      config,
      ownerSpec: 'simulation-lifecycle',
    });

    new JobStateMachine(stack, 'Run', {
      config,
      machine: 'run',
      stateMachineName: 'SimTJ-Dev-Run',
      roleStatements: statementsFor('run-machine', config),
      states: runStates(),
      startAt: 'RunValidator',
      machineTimeoutSeconds: config.compute.runTaskTimeoutSeconds + 600,
      validationState: 'RunFinalizer',
    });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      TracingConfiguration: { Enabled: true },
    });
    // With tracing on, the role also carries the sanctioned X-Ray write actions.
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(policies).toContain('xray:PutTraceSegments');
  });

  it('retains the vended-log group with 90-day retention in demo', () => {
    const config = loadConfig(reader({ env: 'demo', region: 'us-west-2' }), {});
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Demo-Simulation', {
      config,
      ownerSpec: 'simulation-lifecycle',
    });

    new JobStateMachine(stack, 'Run', {
      config,
      machine: 'run',
      stateMachineName: 'SimTJ-Demo-Run',
      roleStatements: statementsFor('run-machine', config),
      states: runStates(),
      startAt: 'RunValidator',
      machineTimeoutSeconds: config.compute.runTaskTimeoutSeconds + 600,
      validationState: 'RunFinalizer',
    });

    Template.fromStack(stack).hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/vendedlogs/states/SimTJ-Demo-Run',
      RetentionInDays: 90,
    });
  });

  it('rejects a definition with a path to SUCCEEDED that bypasses validation', () => {
    const config = devConfig();
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Simulation', {
      config,
      ownerSpec: 'simulation-lifecycle',
    });

    // A broken definition: SumoTask writes SUCCEEDED directly, so there is a
    // path RunValidator -> SumoTask -> Done that never visits RunFinalizer.
    const broken = runStates();
    (broken['SumoTask'] as { Comment: string }).Comment = 'simtj:writes=RUNNING SUCCEEDED';

    expect(
      () =>
        new JobStateMachine(stack, 'Run', {
          config,
          machine: 'run',
          stateMachineName: 'SimTJ-Dev-Run',
          roleStatements: statementsFor('run-machine', config),
          states: broken,
          startAt: 'RunValidator',
          machineTimeoutSeconds: config.compute.runTaskTimeoutSeconds + 600,
          validationState: 'RunFinalizer',
        }),
    ).toThrow(/bypasses the validation state/);
  });
});
