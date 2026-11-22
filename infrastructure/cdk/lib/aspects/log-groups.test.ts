// Full construct unit tests for the LogGroupAspect (task 7.7). The whole-app
// scan (R-10) is the authoritative "no function without LoggingConfig.LogGroup"
// gate; these tests pin the aspect's behaviour directly: it creates a
// retention-bounded JSON log group for any framework Lambda lacking one
// (including the BucketDeployment provider CDK synthesizes), applies the
// Environment retention and removal policy, and leaves an already-managed
// function — every ComponentFunction — untouched.

import { App, Aspects, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { CfnFunction } from 'aws-cdk-lib/aws-lambda';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Bucket, type IBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { describe, expect, it } from 'vitest';

import { LogGroupAspect, hasExplicitLogGroup, logGroupAspectFromConfig } from './log-groups.js';

function unmanagedFunction(scope: Construct, id: string): CfnFunction {
  return new CfnFunction(scope, id, {
    code: { zipFile: 'exports.handler = async () => {};' },
    role: 'arn:aws:iam::123456789012:role/fake',
    runtime: 'nodejs20.x',
    handler: 'index.handler',
  });
}

describe('LogGroupAspect', () => {
  it('creates a retention-bounded JSON log group for a function without one', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Example');
    unmanagedFunction(stack, 'Provider');
    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 30, removalPolicy: RemovalPolicy.DESTROY }),
    );

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
    template.hasResourceProperties('AWS::Lambda::Function', {
      LoggingConfig: { LogFormat: 'JSON' },
    });
  });

  it('applies the demo retention and retains the group', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Demo-Example');
    unmanagedFunction(stack, 'Provider');
    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 90, removalPolicy: RemovalPolicy.RETAIN }),
    );

    const template = Template.fromStack(stack);
    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 90 },
      DeletionPolicy: 'Retain',
    });
  });

  it('leaves a function that already declares a log group untouched', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Managed');
    const fn = unmanagedFunction(stack, 'Managed');
    fn.loggingConfig = { logGroup: '/aws/lambda/explicit', logFormat: 'JSON' };
    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 30, removalPolicy: RemovalPolicy.DESTROY }),
    );

    // No new log group was synthesized by the aspect.
    Template.fromStack(stack).resourceCountIs('AWS::Logs::LogGroup', 0);
  });

  it('gives the BucketDeployment provider function a retention-bounded JSON log group', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Web', {
      env: { account: '123456789012', region: 'us-west-2' },
    });
    const bucket = new Bucket(stack, 'WebBucket');
    // BucketDeployment synthesizes a framework Lambda nobody writes by hand —
    // exactly the function the aspect must catch so it never leaks an unbounded
    // /aws/lambda log group.
    new BucketDeployment(stack, 'DeployWeb', {
      sources: [Source.data('index.html', '<html></html>')],
      destinationBucket: bucket as IBucket,
    });

    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 30, removalPolicy: RemovalPolicy.DESTROY }),
    );

    const template = Template.fromStack(stack);
    // Every Lambda function in the stack — including the BucketDeployment
    // provider — now declares a LoggingConfig.LogGroup with JSON format.
    const functions = template.findResources('AWS::Lambda::Function');
    expect(Object.keys(functions).length).toBeGreaterThan(0);
    for (const fn of Object.values(functions)) {
      const logging = (
        fn.Properties as { LoggingConfig?: { LogGroup?: unknown; LogFormat?: string } }
      ).LoggingConfig;
      expect(logging?.LogGroup).toBeDefined();
      expect(logging?.LogFormat).toBe('JSON');
    }
    // The created groups carry the Environment retention.
    template.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
  });

  it('gives a CustomResourceProvider handler (raw CfnResource) a JSON log group', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-AutoDelete', {
      env: { account: '123456789012', region: 'us-west-2' },
    });
    // A bucket with autoDeleteObjects synthesizes the
    // Custom::S3AutoDeleteObjects provider handler, which CDK emits as a RAW
    // CfnResource of type AWS::Lambda::Function — not a CfnFunction. This is the
    // exact node kind the typed-only gate used to skip, leaking an unbounded
    // log group.
    new Bucket(stack, 'Ephemeral', {
      autoDeleteObjects: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 30, removalPolicy: RemovalPolicy.DESTROY }),
    );

    const template = Template.fromStack(stack);
    const functions = template.findResources('AWS::Lambda::Function');
    expect(Object.keys(functions).length).toBeGreaterThan(0);
    // Every Lambda function — including the raw-CfnResource provider handler —
    // now declares a LoggingConfig.LogGroup with JSON format.
    for (const fn of Object.values(functions)) {
      const logging = (
        fn.Properties as { LoggingConfig?: { LogGroup?: unknown; LogFormat?: string } }
      ).LoggingConfig;
      expect(logging?.LogGroup).toBeDefined();
      expect(logging?.LogFormat).toBe('JSON');
    }
    template.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
  });
});

describe('LogGroupAspect name uniqueness', () => {
  it('gives two same-id functions in one stack distinct log group names', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Dup');
    // Two framework handlers can share a construct id (`Handler`) under
    // different parents; their derived log group names must still differ.
    unmanagedFunction(new Construct(stack, 'A'), 'Handler');
    unmanagedFunction(new Construct(stack, 'B'), 'Handler');
    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 30, removalPolicy: RemovalPolicy.DESTROY }),
    );
    const groups = Object.values(Template.fromStack(stack).findResources('AWS::Logs::LogGroup'));
    const names = groups.map((g) => (g.Properties as { LogGroupName: string }).LogGroupName);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names[0]).toBe('/aws/lambda/SimTJ-Dev-Dup-Handler');
  });
});
describe('LogGroupAspect logical-ID stability', () => {
  function synthIds(withExtra: boolean): Record<string, string> {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Stable');
    if (withExtra) {
      // Unrelated function in another stack, visited BEFORE this stack's.
      unmanagedFunction(new Stack(app, 'SimTJ-Dev-Earlier'), 'Extra');
      unmanagedFunction(new Construct(stack, 'Z'), 'Extra');
    }
    unmanagedFunction(new Construct(stack, 'A'), 'Handler');
    unmanagedFunction(new Construct(stack, 'B'), 'Handler');
    Aspects.of(app).add(
      new LogGroupAspect({ retentionDays: 30, removalPolicy: RemovalPolicy.DESTROY }),
    );
    const groups = Template.fromStack(stack).findResources('AWS::Logs::LogGroup');
    const ids: Record<string, string> = {};
    for (const [id, g] of Object.entries(groups)) {
      ids[(g.Properties as { LogGroupName: string }).LogGroupName] = id;
    }
    return ids;
  }
  it('does not change existing log group logical IDs when an unrelated function is added', () => {
    const before = synthIds(false);
    const after = synthIds(true);
    expect(Object.keys(before)).toHaveLength(2);
    for (const [name, id] of Object.entries(before)) {
      expect(after[name]).toBe(id);
    }
  });
});
describe('logGroupAspectFromConfig', () => {
  it('builds a dev aspect that destroys its groups with 30-day retention', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-FromConfig');
    unmanagedFunction(stack, 'Provider');
    Aspects.of(app).add(
      logGroupAspectFromConfig({
        observability: { retentionDays: 30 },
        removal: { stateful: 'DESTROY' },
      } as Parameters<typeof logGroupAspectFromConfig>[0]),
    );

    const template = Template.fromStack(stack);
    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 30 },
      DeletionPolicy: 'Delete',
    });
  });

  it('builds a demo aspect that retains its groups with 90-day retention', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Demo-FromConfig');
    unmanagedFunction(stack, 'Provider');
    Aspects.of(app).add(
      logGroupAspectFromConfig({
        observability: { retentionDays: 90 },
        removal: { stateful: 'RETAIN' },
      } as Parameters<typeof logGroupAspectFromConfig>[0]),
    );

    const template = Template.fromStack(stack);
    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 90 },
      DeletionPolicy: 'Retain',
    });
  });
});

describe('hasExplicitLogGroup', () => {
  it('is false for an unset loggingConfig and true for a set logGroup', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Probe');
    const fn = unmanagedFunction(stack, 'Probe');
    expect(hasExplicitLogGroup(fn)).toBe(false);
    fn.loggingConfig = { logGroup: '/aws/lambda/x' };
    expect(hasExplicitLogGroup(fn)).toBe(true);
  });
});
