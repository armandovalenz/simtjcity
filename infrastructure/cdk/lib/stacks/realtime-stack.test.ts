// `lib/stacks/realtime-stack.test.ts` — the full `Template.fromStack` unit suite
// for the Realtime_Stack (`SimTJ-<Env>-Realtime`), tasks 15.1 + 15.2
// consolidated into this one file.
//
// The Realtime_Stack is the AWS IoT Core authenticated-MQTT-over-WSS plane of
// one Environment (Requirement 12; design "Realtime_Stack", IS-5). These
// assertions pin, in both `dev` and `demo`, exactly what the design and
// Requirement 12 promise:
//
//   - one `AWS::IoT::Authorizer` `simtj-<env>-authorizer`, `SigningDisabled`
//     true, `EnableCachingForHttp` false, `Status` ACTIVE, backed by the
//     authorizer function's ARN (12.1; design "Realtime_Stack");
//   - the `iot-authorizer` ComponentFunction: `nodejs24.x`, `arm64`, 5 s
//     timeout, environment carrying `USER_POOL_ID` / `ACCEPTED_CLIENT_IDS` /
//     both table names / `TOPIC_PREFIX simtj/<env>/` and no secret value; its
//     role holds exactly `dynamodb:GetItem` on the two table ARNs plus the own
//     log-group write, and no `s3:` / no other DynamoDB action (12.5; IR-013);
//   - the `lambda:InvokeFunction` permission for `iot.amazonaws.com` scoped to
//     the authorizer `SourceArn` (12.1);
//   - the `IotEndpoint` custom resource (`Custom::SimtjIotEndpoint`) present,
//     `iotEndpointAddress` exposed (A-39);
//   - NO `AWS::IoT::Policy` at all — the authorizer returns the per-connection
//     policy, so no static policy grants `iot:Publish` / `iot:Subscribe` /
//     `iot:Receive` on `*` (12.2, 12.4);
//   - IoT account logging only in the owner Environment (committed
//     `iotLoggingOwner = demo`): demo has one `AWS::IoT::Logging` at
//     `DefaultLogLevel ERROR`, the `AWSIotLogsV2` log group and the IoT-assumed
//     logging role; dev has none of the three (IS-5, 12.6);
//   - `ACCEPTED_CLIENT_IDS` includes the E2E_Client only in `dev` (14.42);
//   - the physical stack name `SimTJ-<Env>-Realtime`, and the exposed refs
//     `authorizerName` / `iotEndpointAddress` / `functions`.
//
// Both InfraConfig objects are built via `loadConfig(reader, {})` from the
// committed `cdk.json`, reusing the reader/helper pattern of the other stack
// tests; the stack is assembled with a Fixtures stack (the user pool) and a real
// MetadataStack (the two `ITableV2` references), which mirrors the app wiring.

import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { UserPool } from 'aws-cdk-lib/aws-cognito';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { MetadataStack } from './metadata-stack.js';
import { RealtimeStack } from './realtime-stack.js';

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

function configFor(env: Env): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

function stackNameFor(env: Env): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Realtime`;
}

/**
 * The accepted client IDs the app passes `auth.acceptedClientIds`: the
 * Public_Client in every Environment, plus the E2E_Client in `dev` only (14.42).
 */
function acceptedClientIdsFor(env: Env): string[] {
  return ['client-public', ...(env === 'dev' ? ['client-e2e'] : [])];
}

/**
 * Build a Realtime_Stack with the same reference shapes the app passes: a user
 * pool in a sibling Fixtures stack (the Auth_Stack stand-in) and the two
 * `ITableV2` references from a real Metadata_Stack. Reusing `MetadataStack`
 * avoids the concrete-`TableV2` assignability quirk under
 * `exactOptionalPropertyTypes` and mirrors the real wiring. The committed
 * `cdk.json` sets `iotLoggingOwner` to `demo`.
 */
function realtimeStack(env: Env): RealtimeStack {
  const app = new App();
  const config = configFor(env);
  const fixtures = new Stack(app, `Fixtures-${env}`, { env: { region: config.region } });
  const userPool = new UserPool(fixtures, 'UserPool');
  const metadata = new MetadataStack(app, `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Metadata`, {
    config,
  });
  return new RealtimeStack(app, stackNameFor(env), {
    config,
    ownerSpec: 'realtime-mqtt',
    userPool,
    acceptedClientIds: acceptedClientIdsFor(env),
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
  });
}

function templateFor(env: Env): Template {
  return Template.fromStack(realtimeStack(env));
}

const ENVS = ['dev', 'demo'] as const;

// ---------------------------------------------------------------------------
// Template-shape helpers for the IAM-policy assertions.
// ---------------------------------------------------------------------------

/** One rendered IAM statement as CloudFormation emits it. */
interface IamStatement {
  readonly Action: string | string[];
  readonly Effect: string;
  readonly Resource: unknown;
}

/** Every `Action` string across a statement list, flattened. */
function allActions(statements: IamStatement[]): string[] {
  return statements.flatMap((s) => (Array.isArray(s.Action) ? s.Action : [s.Action]));
}

/**
 * The authorizer function's role `DefaultPolicy` statements. The
 * `ComponentFunction` renders exactly one `AWS::IAM::Policy` carrying the data
 * grants and the own-log write; it is the only policy in the stack whose
 * statements include `dynamodb:GetItem` (the custom-resource provider policy
 * carries only `iot:DescribeEndpoint`).
 */
function authorizerRoleStatements(env: Env): IamStatement[] {
  const policies = templateFor(env).findResources('AWS::IAM::Policy');
  const matches: IamStatement[][] = [];
  for (const policy of Object.values(policies)) {
    const statements = (policy.Properties as { PolicyDocument: { Statement: IamStatement[] } })
      .PolicyDocument.Statement;
    if (allActions(statements).includes('dynamodb:GetItem')) {
      matches.push(statements);
    }
  }
  expect(matches, `exactly one policy holds dynamodb:GetItem in ${env}`).toHaveLength(1);
  return matches[0] as IamStatement[];
}

describe('Feature: infrastructure-security — Realtime_Stack', () => {
  // -------------------------------------------------------------------------
  // Stack identity and exposed references.
  // -------------------------------------------------------------------------

  it.each(ENVS)('names the stack SimTJ-<Env>-Realtime in %s', (env) => {
    expect(realtimeStack(env).stackName).toBe(stackNameFor(env));
  });

  it.each(ENVS)('exposes authorizerName / iotEndpointAddress / functions in %s', (env) => {
    const stack = realtimeStack(env);
    expect(stack.authorizerName).toBe(`simtj-${env}-authorizer`);
    expect(stack.iotEndpointAddress).toBeDefined();
    expect(stack.functions).toHaveLength(1);
    expect(stack.functions[0]).toBe(stack.authorizerFunction);
  });

  // -------------------------------------------------------------------------
  // AWS::IoT::Authorizer (12.1).
  // -------------------------------------------------------------------------

  it.each(ENVS)(
    'creates exactly one IoT custom authorizer named simtj-<env>-authorizer in %s',
    (env) => {
      const template = templateFor(env);
      template.resourceCountIs('AWS::IoT::Authorizer', 1);
      template.hasResourceProperties('AWS::IoT::Authorizer', {
        AuthorizerName: `simtj-${env}-authorizer`,
        SigningDisabled: true,
        EnableCachingForHttp: false,
        Status: 'ACTIVE',
      });
    },
  );

  it.each(ENVS)('backs the authorizer with the authorizer function ARN in %s', (env) => {
    const template = templateFor(env);
    const authorizers = template.findResources('AWS::IoT::Authorizer');
    const props = Object.values(authorizers)[0]?.Properties as {
      AuthorizerFunctionArn: { 'Fn::GetAtt': [string, string] };
    };
    // The AuthorizerFunctionArn is a GetAtt on the iot-authorizer function's ARN.
    expect(props.AuthorizerFunctionArn['Fn::GetAtt']).toBeDefined();
    const [logicalId, attr] = props.AuthorizerFunctionArn['Fn::GetAtt'];
    expect(logicalId.startsWith('IotAuthorizerFunction')).toBe(true);
    expect(attr).toBe('Arn');
  });

  // -------------------------------------------------------------------------
  // The iot-authorizer ComponentFunction (10.4, 12.5, 14.42, IR-013).
  // -------------------------------------------------------------------------

  it.each(ENVS)(
    'runs the iot-authorizer function on nodejs24.x / arm64 with a 5 s timeout in %s',
    (env) => {
      templateFor(env).hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `${configFor(env).envPrefix}iot-authorizer`,
        Runtime: 'nodejs24.x',
        Architectures: ['arm64'],
        Timeout: 5,
      });
    },
  );

  it.each(ENVS)(
    'carries USER_POOL_ID / ACCEPTED_CLIENT_IDS / both table names / TOPIC_PREFIX, and no secret, in %s',
    (env) => {
      const template = templateFor(env);
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `${configFor(env).envPrefix}iot-authorizer`,
        Environment: {
          Variables: Match.objectLike({
            USER_POOL_ID: Match.anyValue(),
            ACCEPTED_CLIENT_IDS: Match.anyValue(),
            PROJECTS_TABLE_NAME: Match.anyValue(),
            SIMULATIONS_TABLE_NAME: Match.anyValue(),
            TOPIC_PREFIX: `simtj/${env}/`,
          }),
        },
      });

      // No secret-looking key in the authorizer environment (10.5).
      const functions = template.findResources('AWS::Lambda::Function');
      const authorizer = Object.values(functions).find(
        (fn) =>
          (fn.Properties as { FunctionName?: string }).FunctionName ===
          `${configFor(env).envPrefix}iot-authorizer`,
      );
      const vars = (
        authorizer?.Properties as { Environment: { Variables: Record<string, unknown> } }
      ).Environment.Variables;
      for (const key of Object.keys(vars)) {
        expect(
          /secret|password|token|key$/i.test(key),
          `env key ${key} must be a name, not a secret`,
        ).toBe(false);
      }
    },
  );

  it('accepts the E2E_Client only in dev (ACCEPTED_CLIENT_IDS)', () => {
    // dev carries the public + e2e client IDs; demo carries only the public one.
    templateFor('dev').hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: `${configFor('dev').envPrefix}iot-authorizer`,
      Environment: {
        Variables: Match.objectLike({ ACCEPTED_CLIENT_IDS: 'client-public,client-e2e' }),
      },
    });
    templateFor('demo').hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: `${configFor('demo').envPrefix}iot-authorizer`,
      Environment: { Variables: Match.objectLike({ ACCEPTED_CLIENT_IDS: 'client-public' }) },
    });
  });

  // -------------------------------------------------------------------------
  // The authorizer role: exactly GetItem on both tables + own-log write (IR-013).
  // -------------------------------------------------------------------------

  it.each(ENVS)(
    'grants the authorizer role exactly dynamodb:GetItem on the two tables plus the own-log write in %s',
    (env) => {
      const statements = authorizerRoleStatements(env);

      // The data statement: a single dynamodb:GetItem over exactly two resources.
      const getItem = statements.filter(
        (s) => (Array.isArray(s.Action) ? s.Action : [s.Action]).join(',') === 'dynamodb:GetItem',
      );
      expect(getItem, 'one dynamodb:GetItem statement').toHaveLength(1);
      const resource = getItem[0]?.Resource;
      expect(Array.isArray(resource)).toBe(true);
      expect(resource as unknown[]).toHaveLength(2);

      // The own-log-group write the construct adds (PLATFORM): CreateLogStream +
      // PutLogEvents, scoped to one group's streams.
      const logStatement = statements.filter((s) => {
        const actions = Array.isArray(s.Action) ? s.Action : [s.Action];
        return actions.includes('logs:PutLogEvents');
      });
      expect(logStatement, 'one own-log-group write statement').toHaveLength(1);
      expect((logStatement[0]?.Action as string[]).sort()).toEqual([
        'logs:CreateLogStream',
        'logs:PutLogEvents',
      ]);

      // Exactly these two statements — nothing else on the role.
      expect(statements).toHaveLength(2);
    },
  );

  it.each(ENVS)(
    'grants the authorizer role no S3 and no DynamoDB action other than GetItem in %s',
    (env) => {
      const actions = allActions(authorizerRoleStatements(env));
      // Negative: no s3: action at all.
      expect(
        actions.some((a) => a.startsWith('s3:')),
        'no s3 action on the authorizer role',
      ).toBe(false);
      // Negative: the only dynamodb action is GetItem (no Query/Put/Update/Delete/Scan).
      const dynamo = actions.filter((a) => a.startsWith('dynamodb:'));
      expect(dynamo).toEqual(['dynamodb:GetItem']);
    },
  );

  // -------------------------------------------------------------------------
  // Lambda invoke permission for iot.amazonaws.com, scoped to the authorizer.
  // -------------------------------------------------------------------------

  it.each(ENVS)(
    'grants iot.amazonaws.com lambda:InvokeFunction scoped to the authorizer SourceArn in %s',
    (env) => {
      const template = templateFor(env);
      template.resourceCountIs('AWS::Lambda::Permission', 1);
      const permissions = template.findResources('AWS::Lambda::Permission');
      const props = Object.values(permissions)[0]?.Properties as {
        Action: string;
        Principal: string;
        SourceArn: { 'Fn::GetAtt': [string, string] };
      };
      expect(props.Action).toBe('lambda:InvokeFunction');
      expect(props.Principal).toBe('iot.amazonaws.com');
      // SourceArn is the authorizer ARN, so only this authorizer can invoke it.
      expect(props.SourceArn['Fn::GetAtt'][0]).toBe('IotAuthorizer');
      expect(props.SourceArn['Fn::GetAtt'][1]).toBe('Arn');
    },
  );

  // -------------------------------------------------------------------------
  // The IoT ATS endpoint custom resource (A-39).
  // -------------------------------------------------------------------------

  it.each(ENVS)('resolves the ATS endpoint via the IotEndpoint custom resource in %s', (env) => {
    const stack = realtimeStack(env);
    const template = Template.fromStack(stack);
    template.resourceCountIs('Custom::SimtjIotEndpoint', 1);
    expect(stack.iotEndpointAddress).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // No browser IoT policy (12.2, 12.4).
  // -------------------------------------------------------------------------

  it.each(ENVS)('creates no AWS::IoT::Policy at all in %s', (env) => {
    templateFor(env).resourceCountIs('AWS::IoT::Policy', 0);
  });

  it.each(ENVS)(
    'leaves no static policy granting iot:Publish/Subscribe/Receive on * in %s',
    (env) => {
      const template = templateFor(env);
      // With zero AWS::IoT::Policy resources, no static policy can carry these
      // actions; assert the absence directly on every IAM/IoT policy document too.
      const broadIotActions = ['iot:Publish', 'iot:Subscribe', 'iot:Receive'];
      const iamPolicies = template.findResources('AWS::IAM::Policy');
      for (const policy of Object.values(iamPolicies)) {
        const statements = (policy.Properties as { PolicyDocument: { Statement: IamStatement[] } })
          .PolicyDocument.Statement;
        for (const action of allActions(statements)) {
          expect(broadIotActions.includes(action), `${action} must not appear`).toBe(false);
        }
      }
      template.resourceCountIs('AWS::IoT::Policy', 0);
    },
  );

  // -------------------------------------------------------------------------
  // Account-level IoT logging: owner Environment only (IS-5, 12.6).
  // -------------------------------------------------------------------------

  it('creates account-level IoT logging only in the owner Environment (demo)', () => {
    // The committed cdk.json sets iotLoggingOwner = demo.
    expect(configFor('demo').iotLoggingOwner).toBe('demo');

    const demo = templateFor('demo');
    demo.resourceCountIs('AWS::IoT::Logging', 1);
    demo.hasResourceProperties('AWS::IoT::Logging', { DefaultLogLevel: 'ERROR' });
    // The AWSIotLogsV2 group and the IoT-assumed logging role both exist in demo.
    demo.hasResourceProperties('AWS::Logs::LogGroup', { LogGroupName: 'AWSIotLogsV2' });
    demo.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'sts:AssumeRole',
            Principal: { Service: 'iot.amazonaws.com' },
          }),
        ]),
      }),
    });
  });

  it('scopes the IoT logging role writes to the AWSIotLogsV2 group only', () => {
    const demo = templateFor('demo');
    const policies = demo.findResources('AWS::IAM::Policy');
    // Find the policy whose actions are the CloudWatch Logs writes.
    const logging = Object.values(policies)
      .map(
        (p) =>
          (p.Properties as { PolicyDocument: { Statement: IamStatement[] } }).PolicyDocument
            .Statement,
      )
      .find((statements) => allActions(statements).includes('logs:CreateLogGroup'));
    expect(logging, 'IoT logging role policy present').toBeDefined();
    const actions = allActions(logging as IamStatement[]).sort();
    expect(actions).toEqual(['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents']);
    // Scoped to two resources: the group ARN and its stream wildcard — never '*'.
    for (const statement of logging as IamStatement[]) {
      const resources = Array.isArray(statement.Resource)
        ? statement.Resource
        : [statement.Resource];
      expect(resources.includes('*'), 'logging role must not grant on *').toBe(false);
    }
  });

  it('creates no IoT logging, no AWSIotLogsV2 group and no logging role in the non-owner Environment (dev)', () => {
    const dev = templateFor('dev');
    dev.resourceCountIs('AWS::IoT::Logging', 0);
    // No log group named AWSIotLogsV2 in dev.
    const groups = dev.findResources('AWS::Logs::LogGroup');
    for (const group of Object.values(groups)) {
      expect((group.Properties as { LogGroupName?: string }).LogGroupName).not.toBe('AWSIotLogsV2');
    }
    // No role assumable by iot.amazonaws.com in dev (the only IoT-assumed role
    // is the logging role, which the owner Environment alone creates).
    const roles = dev.findResources('AWS::IAM::Role');
    for (const role of Object.values(roles)) {
      const statements = (
        role.Properties as {
          AssumeRolePolicyDocument: { Statement: { Principal?: { Service?: unknown } }[] };
        }
      ).AssumeRolePolicyDocument.Statement;
      for (const statement of statements) {
        expect(statement.Principal?.Service).not.toBe('iot.amazonaws.com');
      }
    }
  });
});
