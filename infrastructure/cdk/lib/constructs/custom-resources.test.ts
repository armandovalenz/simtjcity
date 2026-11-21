// Full construct unit tests for the three custom-resource constructs (task 7.7):
// IotEndpoint, SesIdentityPolicy and SesVerificationWaiter.
//
// These are the three places the app needs a value AWS exposes only at deploy
// time (the IoT ATS endpoint) or an SES operation CDK has no L2 for (the
// sending-authorization policy, the verification wait). The design pins each to
// a narrow, reviewed provider policy, and these tests assert those guarantees
// against the synthesized template:
//   - the custom-resource types (Custom::SimtjIotEndpoint,
//     Custom::SimtjSesIdentityPolicy, Custom::SimtjSesVerificationWaiter);
//   - scoped provider policies (the SES providers to their identity ARN, the
//     waiter to ses:GetEmailIdentity on the ARN);
//   - iot:DescribeEndpoint on `*` — the one sanctioned exception — and nowhere
//     else;
//   - no ses:Send* on any provider role (NO_SES_SEND, 14.33);
//   - the SES sending-authorization policy conditions (aws:SourceAccount,
//     aws:SourceArn = user pool, ses:FromAddress = sender), Cognito principal
//     and the two send actions on the identity.

import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import { IotEndpoint } from './iot-endpoint.js';
import { SesIdentityPolicy } from './ses-identity-policy.js';
import { SesVerificationWaiter } from './ses-verification-waiter.js';

const ACCOUNT = '123456789012';
const REGION = 'us-west-2';
const IDENTITY = 'forkork.com';
const IDENTITY_ARN = `arn:aws:ses:${REGION}:${ACCOUNT}:identity/${IDENTITY}`;
const USER_POOL_ARN = `arn:aws:cognito-idp:${REGION}:${ACCOUNT}:userpool/${REGION}_abc123`;
const SENDER = 'noreply@forkork.com';

function stack(): Stack {
  const app = new App();
  return new Stack(app, 'TestStack', { env: { account: ACCOUNT, region: REGION } });
}

describe('IotEndpoint', () => {
  it('synthesizes one custom resource and exposes the endpoint address token', () => {
    const s = stack();
    const endpoint = new IotEndpoint(s, 'IotEndpoint');

    // The address is a deploy-time token, so it resolves to an object, not a string.
    expect(s.resolve(endpoint.endpointAddress)).toBeDefined();

    const template = Template.fromStack(s);
    template.resourceCountIs('Custom::SimtjIotEndpoint', 1);
  });

  it('grants exactly iot:DescribeEndpoint on `*` — the one sanctioned exception', () => {
    const s = stack();
    new IotEndpoint(s, 'IotEndpoint');

    const template = Template.fromStack(s);
    // The provider policy carries iot:DescribeEndpoint on the resourceless `*`.
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [{ Action: 'iot:DescribeEndpoint', Effect: 'Allow', Resource: '*' }],
      },
    });

    // No other action is granted on `*`: the whole policy set contains exactly
    // one statement, and it is the DescribeEndpoint exception.
    const policies = template.findResources('AWS::IAM::Policy');
    const statements = Object.values(policies).flatMap((p) => {
      const doc = (p.Properties as { PolicyDocument?: { Statement?: unknown[] } }).PolicyDocument;
      return doc?.Statement ?? [];
    });
    expect(statements).toHaveLength(1);
  });
});

describe('SesIdentityPolicy', () => {
  function build(s: Stack): void {
    new SesIdentityPolicy(s, 'SesPolicy', {
      identity: IDENTITY,
      identityArn: IDENTITY_ARN,
      policyName: 'simtj-dev-cognito-send',
      userPoolArn: USER_POOL_ARN,
      senderAddress: SENDER,
    });
  }

  it('synthesizes the cognito-send policy custom resource', () => {
    const s = stack();
    build(s);
    Template.fromStack(s).resourceCountIs('Custom::SimtjSesIdentityPolicy', 1);
  });

  it('limits the provider role to the three policy actions on the identity ARN', () => {
    const s = stack();
    build(s);

    // The provider role carries exactly the create/update/delete policy actions
    // on the identity ARN and never ses:Send*.
    Template.fromStack(s).hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Action: [
              'ses:CreateEmailIdentityPolicy',
              'ses:UpdateEmailIdentityPolicy',
              'ses:DeleteEmailIdentityPolicy',
            ],
            Effect: 'Allow',
            Resource: IDENTITY_ARN,
          },
        ],
      },
    });

    const serialized = JSON.stringify(Template.fromStack(s).findResources('AWS::IAM::Policy'));
    expect(serialized).not.toContain('ses:SendEmail');
    expect(serialized).not.toContain('ses:SendRawEmail');
  });

  it('installs the sending-authorization policy document with the Cognito principal, send actions and conditions', () => {
    const s = stack();
    build(s);

    const template = Template.fromStack(s);
    const resources = template.findResources('Custom::SimtjSesIdentityPolicy');
    const resource = Object.values(resources)[0];
    const props = (resource?.Properties ?? {}) as { Create?: string; Update?: string };

    // onCreate/onUpdate carry the SDK call; the Policy parameter is the sending-
    // authorization document as a JSON string.
    const create = JSON.parse(props.Create ?? '{}') as {
      parameters?: { PolicyName?: string; Policy?: string };
    };
    expect(create.parameters?.PolicyName).toBe('simtj-dev-cognito-send');

    const policyDoc = JSON.parse(create.parameters?.Policy ?? '{}') as {
      Statement?: {
        Principal?: { Service?: string };
        Action?: string[];
        Resource?: string;
        Condition?: { StringEquals?: Record<string, string> };
      }[];
    };
    const statement = policyDoc.Statement?.[0];

    // Principal: Cognito only.
    expect(statement?.Principal?.Service).toBe('cognito-idp.amazonaws.com');
    // Actions: the two send actions on the identity.
    expect(statement?.Action).toEqual(['ses:SendEmail', 'ses:SendRawEmail']);
    expect(statement?.Resource).toBe(IDENTITY_ARN);
    // Conditions: account, user pool and the From address.
    expect(statement?.Condition?.StringEquals).toEqual({
      'aws:SourceAccount': ACCOUNT,
      'aws:SourceArn': USER_POOL_ARN,
      'ses:FromAddress': SENDER,
    });
  });
});

describe('SesVerificationWaiter', () => {
  it('synthesizes a provider-backed custom resource scoped to ses:GetEmailIdentity', () => {
    const s = stack();
    new SesVerificationWaiter(s, 'Waiter', {
      identity: IDENTITY,
      identityArn: IDENTITY_ARN,
    });

    const template = Template.fromStack(s);
    template.resourceCountIs('Custom::SimtjSesVerificationWaiter', 1);

    // The isComplete handler's role grants exactly ses:GetEmailIdentity on the ARN.
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          { Action: 'ses:GetEmailIdentity', Effect: 'Allow', Resource: IDENTITY_ARN },
        ]),
      },
    });

    // No send action appears anywhere in the waiter's policies (NO_SES_SEND).
    const serialized = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(serialized).not.toContain('ses:SendEmail');
    expect(serialized).not.toContain('ses:SendRawEmail');
  });

  it('carries the identity and identity ARN as custom-resource properties', () => {
    const s = stack();
    new SesVerificationWaiter(s, 'Waiter', {
      identity: IDENTITY,
      identityArn: IDENTITY_ARN,
    });

    Template.fromStack(s).hasResourceProperties('Custom::SimtjSesVerificationWaiter', {
      Identity: IDENTITY,
      IdentityArn: IDENTITY_ARN,
    });
  });

  it('uses no AWS-managed policy and enables waiter state machine logging', () => {
    const s = stack();
    new SesVerificationWaiter(s, 'Waiter', { identity: IDENTITY, identityArn: IDENTITY_ARN });
    const template = Template.fromStack(s);

    // Every role is authored with inline log permissions: no managed policy.
    const roles = Object.values(template.findResources('AWS::IAM::Role')) as {
      Properties: { ManagedPolicyArns?: unknown };
    }[];
    expect(roles.length).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(roles)).not.toContain('AWSLambdaBasicExecutionRole');
    for (const role of roles) {
      expect(role.Properties.ManagedPolicyArns).toBeUndefined();
    }

    // The waiter state machine logs ALL events without execution data.
    template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      LoggingConfiguration: { Level: 'ALL', IncludeExecutionData: false },
    });

    // Every Lambda function writes to an explicit log group.
    const fns = Object.values(template.findResources('AWS::Lambda::Function')) as {
      Properties: { LoggingConfig?: { LogGroup?: unknown } };
    }[];
    for (const fn of fns) {
      expect(fn.Properties.LoggingConfig?.LogGroup).toBeDefined();
    }
  });
});
