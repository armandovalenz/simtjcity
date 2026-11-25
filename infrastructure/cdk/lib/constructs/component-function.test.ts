// Full construct unit tests for ComponentFunction (task 7.7).
//
// One ComponentFunction is one Component_Role: an arm64 Lambda with its own IAM
// role, its own log group and (when asynchronous) its own on-failure queue. The
// role's data statements come only from PERMISSIONS through toPolicyStatements;
// the construct adds exactly one statement the table omits — the own-log-group
// write. These tests assert each design guarantee against the synthesized
// template:
//   - arm64, nodejs24.x vs python3.12 split (Python only for the four AI IDs);
//   - physical naming SimTJ-<Env>-<componentId>;
//   - own log group /aws/lambda/<name> with 30 (dev) / 90 (demo) retention,
//     JSON log format and the application log level (DEBUG dev, INFO demo);
//   - the rendered-from-PERMISSIONS role policy per component;
//   - the own-log-group logs:CreateLogStream/PutLogEvents statement;
//   - X-Ray tracing toggle;
//   - assertNoSecretEnv;
//   - the async on-failure SQS queue (SSE, TLS-only, 14-day retention);
//   - the route <=29s guard and the AI-worker exemption.

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import type { ArnContext } from '../permissions.js';
import { SimtjStack } from './simtj-stack.js';
import { ComponentFunction, assertNoSecretEnv } from './component-function.js';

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

function configFor(env: 'dev' | 'demo', top: Record<string, unknown> = {}): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2', ...top }), {});
}

/** A literal ArnContext fixture, as the design permits tests to supply. */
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
      userPoolId: 'us-west-2_pool',
      functionName: (cid) => `${config.envPrefix}${cid}`,
      roleName: (rid) => `${config.envPrefix}${rid}-role`,
      stateMachineName: (name) => `${config.envPrefix}${name}`,
      agentRuntimeId: (agent) => `simtj_${config.env}_${agent}`,
      ecrRepoName: (repo) => `${config.lowerPrefix}${repo}`,
      taskDefinitionFamily: (job) => `${config.envPrefix}${job}`,
      simClusterName: `${config.envPrefix}Sim`,
      ownLogGroupArn: 'arn:aws:logs:us-west-2:123456789012:log-group:/placeholder',
      bedrockModelArns: ['arn:aws:bedrock:us-west-2:123456789012:inference-profile/claude'],
      helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
      helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    },
  };
}

class Host extends SimtjStack {}

function host(config: InfraConfig, name = 'SimTJ-Dev-Api'): Host {
  return new Host(new App(), name as `SimTJ-${string}`, { config });
}

describe('ComponentFunction', () => {
  it('creates one function, one role and one own log group for a Node component', () => {
    const config = configFor('dev');
    const stack = host(config);
    const cf = new ComponentFunction(stack, 'Project', {
      config,
      arnContext: arnContext(config),
      componentId: 'project',
      codeDir: 'services/api/dist/project',
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: 29,
      environment: { PROJECTS_TABLE: 'SimTJ-Dev-Projects' },
    });

    expect(cf.fn).toBeDefined();
    expect(cf.role).toBeDefined();
    expect(cf.logGroup).toBeDefined();
    expect(cf.onFailureQueue).toBeUndefined();

    const template = Template.fromStack(stack);

    // Exactly one function, one role (the Component_Role, 3.1) and one own log
    // group. No on-failure queue for a synchronous component.
    template.resourceCountIs('AWS::Lambda::Function', 1);
    template.resourceCountIs('AWS::IAM::Role', 1);
    template.resourceCountIs('AWS::Logs::LogGroup', 1);
    template.resourceCountIs('AWS::SQS::Queue', 0);

    // arm64, nodejs24.x, physical name, JSON logs, application log level DEBUG
    // (dev), X-Ray off (tracing default false).
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'SimTJ-Dev-project',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      LoggingConfig: {
        LogFormat: 'JSON',
        ApplicationLogLevel: 'DEBUG',
        SystemLogLevel: 'INFO',
      },
      TracingConfig: Match.absent(),
    });

    // Own log group /aws/lambda/<name> with dev (30-day) retention.
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/SimTJ-Dev-project',
      RetentionInDays: 30,
    });

    // The role is assumable by Lambda only.
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Principal: { Service: 'lambda.amazonaws.com' } }),
        ]),
      },
    });
  });

  it('renders the project role policy from PERMISSIONS plus the own-log-group write', () => {
    const config = configFor('dev');
    const stack = host(config);
    new ComponentFunction(stack, 'Project', {
      config,
      arnContext: arnContext(config),
      componentId: 'project',
      codeDir: 'services/api/dist/project',
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: 29,
      environment: {},
    });

    const template = Template.fromStack(stack);
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));

    // The project entry (IR-005, IAM audit): the exact commands of the three
    // project routes, each under its own LeadingKeys condition.
    expect(policies).toContain('dynamodb:GetItem');
    expect(policies).toContain('dynamodb:BatchGetItem');
    expect(policies).toContain('dynamodb:UpdateItem');
    expect(policies).toContain('dynamodb:LeadingKeys');
    expect(policies).not.toContain('cognito-idp');
    // The own-log-group statement the construct adds (not emitted by
    // toPolicyStatements): CreateLogStream + PutLogEvents on the group's streams.
    expect(policies).toContain('logs:CreateLogStream');
    expect(policies).toContain('logs:PutLogEvents');
    // The project role never gets a Scan or a wildcard service action.
    expect(policies).not.toContain('dynamodb:Scan');
    expect(policies).not.toContain('"Action":"*"');
  });

  it('applies the LeadingKeys ForAllValues:StringLike PROJECT#* condition on the project policy', () => {
    const config = configFor('dev');
    const stack = host(config);
    new ComponentFunction(stack, 'Project', {
      config,
      arnContext: arnContext(config),
      componentId: 'project',
      codeDir: 'x',
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: 29,
      environment: {},
    });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Condition: {
              'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJECT#*'] },
            },
          }),
        ]),
      },
    });
  });

  it('renders the project-delete-worker ListBucket s3:prefix projects/* condition', () => {
    const config = configFor('dev');
    const stack = host(config);
    new ComponentFunction(stack, 'DeleteWorker', {
      config,
      arnContext: arnContext(config),
      componentId: 'project-delete-worker',
      codeDir: 'x',
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: config.compute.projectDeleteTimeoutSeconds,
      environment: {},
      asyncInvoke: { maxRetryAttempts: 0 },
    });

    const template = Template.fromStack(stack);
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    // ListBucket on the bucket with the s3:prefix projects/* guard (22.4).
    expect(policies).toContain('s3:ListBucket');
    expect(policies).toContain('projects/*');
    // Cascade delete, no DeleteObjectVersion, no Scan (22.4, 22.5).
    expect(policies).toContain('s3:DeleteObject');
    expect(policies).not.toContain('s3:DeleteObjectVersion');
    expect(policies).not.toContain('dynamodb:Scan');
  });

  it('uses 90-day retention and INFO application log level in demo', () => {
    const config = configFor('demo');
    const stack = host(config, 'SimTJ-Demo-Api');
    new ComponentFunction(stack, 'Project', {
      config,
      arnContext: arnContext(config),
      componentId: 'project',
      codeDir: 'x',
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: 29,
      environment: {},
    });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/SimTJ-Demo-project',
      RetentionInDays: 90,
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'SimTJ-Demo-project',
      LoggingConfig: { ApplicationLogLevel: 'INFO' },
    });
  });

  it('enables active X-Ray tracing when observability.tracing is on', () => {
    const config = configFor('dev', { tracing: true });
    expect(config.observability.tracing).toBe(true);
    const stack = host(config);
    new ComponentFunction(stack, 'Project', {
      config,
      arnContext: arnContext(config),
      componentId: 'project',
      codeDir: 'x',
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: 29,
      environment: {},
    });

    Template.fromStack(stack).hasResourceProperties('AWS::Lambda::Function', {
      TracingConfig: { Mode: 'Active' },
    });
  });

  it('uses python3.12 for an AI component and creates the async on-failure SQS queue', () => {
    const config = configFor('dev');
    const stack = host(config);
    const ok = new ComponentFunction(stack, 'PlanningWorker', {
      config,
      arnContext: arnContext(config),
      componentId: 'planning-worker',
      codeDir: 'services/agents/planning/dist/planning-worker',
      handler: 'app.handler',
      runtime: 'python3.12',
      timeoutSeconds: 290,
      environment: {},
      asyncInvoke: { maxRetryAttempts: 0 },
    });
    expect(ok.fn).toBeDefined();
    expect(ok.onFailureQueue).toBeDefined();

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'SimTJ-Dev-planning-worker',
      Runtime: 'python3.12',
      Architectures: ['arm64'],
    });

    // The on-failure queue: SQS-managed SSE, TLS-only, 14-day (1,209,600 s)
    // retention (10.6, 5.15, 22.7).
    template.resourceCountIs('AWS::SQS::Queue', 1);
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'SimTJ-Dev-planning-worker-dlq',
      SqsManagedSseEnabled: true,
      MessageRetentionPeriod: 1_209_600,
    });
    // TLS-only is enforced by a queue policy denying non-SSL transport.
    template.hasResourceProperties('AWS::SQS::QueuePolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });

    // The EventInvokeConfig wires maxRetryAttempts and the on-failure destination.
    template.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      MaximumRetryAttempts: 0,
      DestinationConfig: { OnFailure: Match.anyValue() },
    });
  });

  it('rejects the wrong runtime for an AI component and a Python runtime for a Node component', () => {
    const config = configFor('dev');
    // An AI id forced onto Node is rejected.
    expect(
      () =>
        new ComponentFunction(host(config), 'PlanningWorkerBad', {
          config,
          arnContext: arnContext(config),
          componentId: 'planning-worker',
          codeDir: 'x',
          handler: 'index.handler',
          runtime: 'nodejs24.x',
          timeoutSeconds: 290,
          environment: {},
        }),
    ).toThrow(/python3\.12/);

    // A non-AI id forced onto Python is rejected.
    expect(
      () =>
        new ComponentFunction(host(config), 'ProjectBad', {
          config,
          arnContext: arnContext(config),
          componentId: 'project',
          codeDir: 'x',
          handler: 'app.handler',
          runtime: 'python3.12',
          timeoutSeconds: 29,
          environment: {},
        }),
    ).toThrow(/nodejs24\.x/);
  });

  it('enforces the <= 29 s route guard, exempting the AI workers', () => {
    const config = configFor('dev');
    // A routed Node function above 29 s throws.
    expect(
      () =>
        new ComponentFunction(host(config), 'SlowRoute', {
          config,
          arnContext: arnContext(config),
          componentId: 'project',
          codeDir: 'x',
          handler: 'index.handler',
          runtime: 'nodejs24.x',
          timeoutSeconds: 60,
          environment: {},
          hasRouteIntegration: true,
        }),
    ).toThrow(/API Gateway/);

    // A routed function at exactly 29 s is allowed (boundary).
    expect(
      () =>
        new ComponentFunction(host(config), 'EdgeRoute', {
          config,
          arnContext: arnContext(config),
          componentId: 'project',
          codeDir: 'x',
          handler: 'index.handler',
          runtime: 'nodejs24.x',
          timeoutSeconds: 29,
          environment: {},
          hasRouteIntegration: true,
        }),
    ).not.toThrow();

    // A worker with a (hypothetical) route and a long timeout is exempt (A-44).
    expect(
      () =>
        new ComponentFunction(host(config), 'WorkerRoute', {
          config,
          arnContext: arnContext(config),
          componentId: 'evaluation-worker',
          codeDir: 'x',
          handler: 'app.handler',
          runtime: 'python3.12',
          timeoutSeconds: 290,
          environment: {},
          hasRouteIntegration: true,
        }),
    ).not.toThrow();
  });

  it('assertNoSecretEnv rejects a secret-shaped value but allows name/ARN refs', () => {
    expect(() => {
      assertNoSecretEnv({ API_TOKEN: 'abc123' }, 'test');
    }).toThrow(/secret value/);
    expect(() => {
      assertNoSecretEnv({ DB_PASSWORD: 'hunter2' }, 'test');
    }).toThrow(/secret value/);
    expect(() => {
      assertNoSecretEnv(
        { TLS_KEY: '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----' },
        'test',
      );
    }).toThrow(/private key/);
    // Name/ARN/path references to a secret container are allowed.
    expect(() => {
      assertNoSecretEnv({ E2E_SECRET_ARN: 'arn:aws:secretsmanager:...' }, 'test');
    }).not.toThrow();
    expect(() => {
      assertNoSecretEnv({ API_KEY_PARAMETER_PATH: '/simtj/dev/key' }, 'test');
    }).not.toThrow();
    expect(() => {
      assertNoSecretEnv({ PROJECTS_TABLE: 'SimTJ-Dev-Projects' }, 'test');
    }).not.toThrow();
  });

  it('rejects a secret-shaped environment value at construction', () => {
    const config = configFor('dev');
    expect(
      () =>
        new ComponentFunction(host(config), 'Leaky', {
          config,
          arnContext: arnContext(config),
          componentId: 'project',
          codeDir: 'x',
          handler: 'index.handler',
          runtime: 'nodejs24.x',
          timeoutSeconds: 29,
          environment: { API_TOKEN: 'abc123' },
        }),
    ).toThrow(/secret value/);
  });
});

describe('ComponentFunction requireBuiltCode', () => {
  const props = (config: InfraConfig, componentId: 'project' | 'membership', codeDir: string) => ({
    config,
    arnContext: arnContext(config),
    componentId,
    codeDir,
    handler: 'index.handler',
    runtime: 'nodejs24.x' as const,
    timeoutSeconds: 29,
    environment: {},
  });

  it('defaults to false and keeps the inline placeholder for a missing codeDir', () => {
    const config = configFor('dev');
    expect(config.requireBuiltCode).toBe(false);
    const stack = host(config);
    new ComponentFunction(stack, 'Project', props(config, 'project', '/nonexistent/dist/project'));
    expect(() => Template.fromStack(stack)).not.toThrow();
  });

  it('rejects a non-boolean requireBuiltCode', () => {
    expect(() => configFor('dev', { requireBuiltCode: 'yes' })).toThrow(
      /INVALID.*requireBuiltCode/,
    );
  });

  it('fails synth naming every component whose build output is missing', () => {
    const config = configFor('dev', { requireBuiltCode: 'true' });
    expect(config.requireBuiltCode).toBe(true);
    const stack = host(config);
    new ComponentFunction(stack, 'Project', props(config, 'project', '/nonexistent/dist/project'));
    new ComponentFunction(
      stack,
      'Member',
      props(config, 'membership', '/nonexistent/dist/membership'),
    );
    let message = '';
    try {
      Template.fromStack(stack);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('component "project"');
    expect(message).toContain('/nonexistent/dist/project');
    expect(message).toContain('component "membership"');
  });

  it('accepts an existing directory when requireBuiltCode is true', () => {
    const config = configFor('dev', { requireBuiltCode: true });
    const stack = host(config);
    new ComponentFunction(stack, 'Project', props(config, 'project', __dirname));
    expect(() => Template.fromStack(stack)).not.toThrow();
  });
});
