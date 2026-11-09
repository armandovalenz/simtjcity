// Full Template.fromStack unit tests for the Network_Stack (task 8.2).
//
// The Network_Stack is the cost-conscious IS-2 VPC the Fargate simulation jobs
// run in. These assertions pin the design's guarantees against the synthesized
// CloudFormation template:
//   - exactly one VPC, two AZs laid out via Fn::Select over Fn::GetAZs so synth
//     performs no AZ context lookup;
//   - public subnets only, natGateways: 0 → zero NAT gateway resources;
//   - S3 and DynamoDB gateway VPC endpoints;
//   - the task security group: no ingress, exactly one egress rule TCP 443 to
//     0.0.0.0/0 (allowAllOutbound false);
//   - a VPC flow log for REJECT traffic to a CloudWatch log group with the
//     Environment retention (30 dev / 90 demo) and the cfg.removal policy, plus
//     the FlowLog delivery role;
//   - the physical stack name SimTJ-Dev-Network / SimTJ-Demo-Network.
//
// Both dev and demo InfraConfig objects are built via loadConfig(reader, {})
// from the committed cdk.json, reusing the reader/helper pattern from the
// construct tests (simtj-stack.test.ts, fargate-job.test.ts).

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { NetworkStack } from './network-stack.js';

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

/** The physical stack name `bin/app.ts` passes as `p('Network')`. */
function stackNameFor(env: 'dev' | 'demo'): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Network`;
}

function networkStack(env: 'dev' | 'demo'): NetworkStack {
  const config = configFor(env);
  return new NetworkStack(new App(), stackNameFor(env), { config });
}

describe('NetworkStack', () => {
  it('names the stack SimTJ-Dev-Network / SimTJ-Demo-Network', () => {
    expect(networkStack('dev').stackName).toBe('SimTJ-Dev-Network');
    expect(networkStack('demo').stackName).toBe('SimTJ-Demo-Network');
  });

  it('creates exactly one VPC whose subnets span two AZs via Fn::Select over Fn::GetAZs', () => {
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);

    // One VPC only.
    template.resourceCountIs('AWS::EC2::VPC', 1);

    // Two AZs → two subnets in the single public tier. Each subnet's AZ is an
    // Fn::Select over Fn::GetAZs — the token the SimtjStack override returns —
    // not a concrete zone name, so synth never performs an AZ context lookup.
    const subnets = template.findResources('AWS::EC2::Subnet');
    const subnetList = Object.values(subnets);
    expect(subnetList).toHaveLength(2);

    const azExpressions = subnetList.map(
      (s) =>
        (s.Properties as { AvailabilityZone: { 'Fn::Select': [number, unknown] } })
          .AvailabilityZone,
    );
    azExpressions.forEach((az) => {
      // Each AZ is an Fn::Select index over the Fn::GetAZs token, never a literal.
      expect(az['Fn::Select'][1]).toEqual({ 'Fn::GetAZs': '' });
    });
    // The two subnets select index 0 and index 1 of Fn::GetAZs.
    const selectedIndexes = azExpressions.map((az) => az['Fn::Select'][0]).sort();
    expect(selectedIndexes).toEqual([0, 1]);
  });

  it('synthesizes without any AZ context lookup (no Fn::GetAZs replaced by literals)', () => {
    // A synth that required a real AZ lookup would either throw or embed concrete
    // us-west-2a/b zone names in the subnets instead of the Fn::GetAZs token.
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);
    const json = JSON.stringify(template.toJSON());

    expect(json).toContain('Fn::GetAZs');
    // No resolved, hard-coded availability-zone literals leaked into the template.
    expect(json).not.toContain('us-west-2a');
    expect(json).not.toContain('us-west-2b');
  });

  it('uses public subnets only with no NAT gateway (natGateways: 0)', () => {
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);

    // No NAT gateways and none of the elastic IPs a NAT gateway would require.
    template.resourceCountIs('AWS::EC2::NatGateway', 0);
    template.resourceCountIs('AWS::EC2::EIP', 0);

    // The public subnets carry MapPublicIpOnLaunch: tasks reach AWS via a
    // public IP, and there is no private subnet tier.
    const subnets = template.findResources('AWS::EC2::Subnet');
    const subnetList = Object.values(subnets);
    expect(subnetList).toHaveLength(2);
    subnetList.forEach((s) => {
      expect((s.Properties as { MapPublicIpOnLaunch: boolean }).MapPublicIpOnLaunch).toBe(true);
    });

    // An internet gateway attaches the public subnets to the internet.
    template.resourceCountIs('AWS::EC2::InternetGateway', 1);
  });

  it('adds S3 and DynamoDB gateway VPC endpoints', () => {
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);

    // Exactly two gateway endpoints: S3 and DynamoDB, both of type Gateway.
    template.resourceCountIs('AWS::EC2::VPCEndpoint', 2);

    // S3 gateway endpoint: service name ends in `.s3`, VpcEndpointType Gateway.
    template.hasResourceProperties('AWS::EC2::VPCEndpoint', {
      VpcEndpointType: 'Gateway',
      ServiceName: {
        'Fn::Join': ['', Match.arrayWith([Match.stringLikeRegexp('\\.s3$')])],
      },
    });

    // DynamoDB gateway endpoint: service name ends in `.dynamodb`.
    template.hasResourceProperties('AWS::EC2::VPCEndpoint', {
      VpcEndpointType: 'Gateway',
      ServiceName: {
        'Fn::Join': ['', Match.arrayWith([Match.stringLikeRegexp('\\.dynamodb$')])],
      },
    });
  });

  it('builds a task security group with no ingress and exactly one egress rule (TCP 443 to 0.0.0.0/0)', () => {
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);

    // Exactly one security group — the task security group.
    template.resourceCountIs('AWS::EC2::SecurityGroup', 1);

    const groups = template.findResources('AWS::EC2::SecurityGroup');
    const props = Object.values(groups)[0]?.Properties as {
      SecurityGroupIngress?: unknown[];
      SecurityGroupEgress?: {
        IpProtocol: string;
        FromPort?: number;
        ToPort?: number;
        CidrIp?: string;
      }[];
    };

    // allowAllOutbound: false removes CDK's default allow-all egress rule, and
    // there is no ingress rule at all. CDK omits the Ingress property entirely
    // when there are no ingress rules.
    expect(props.SecurityGroupIngress ?? []).toHaveLength(0);

    // Exactly one egress rule: TCP 443 to 0.0.0.0/0.
    const egress = props.SecurityGroupEgress ?? [];
    expect(egress).toHaveLength(1);
    expect(egress[0]).toMatchObject({
      IpProtocol: 'tcp',
      FromPort: 443,
      ToPort: 443,
      CidrIp: '0.0.0.0/0',
    });

    // There are no standalone egress rules outside the inline list either.
    template.resourceCountIs('AWS::EC2::SecurityGroupEgress', 0);
    template.resourceCountIs('AWS::EC2::SecurityGroupIngress', 0);
  });

  it('delivers a REJECT flow log to a CloudWatch log group with a delivery role', () => {
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);

    // One flow log, REJECT traffic, to CloudWatch Logs.
    template.resourceCountIs('AWS::EC2::FlowLog', 1);
    template.hasResourceProperties('AWS::EC2::FlowLog', {
      ResourceType: 'VPC',
      TrafficType: 'REJECT',
      LogDestinationType: 'cloud-watch-logs',
    });

    // The flow-log group exists.
    template.resourceCountIs('AWS::Logs::LogGroup', 1);

    // The FlowLog construct provisions a delivery role assumable by the VPC
    // flow-logs service.
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: 'vpc-flow-logs.amazonaws.com' },
          }),
        ]),
      }),
    });
  });

  it('uses dev retention (ONE_MONTH / 30 days) and a DESTROY removal policy on the flow-log group', () => {
    const stack = networkStack('dev');
    const template = Template.fromStack(stack);

    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 30 },
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
    });
  });

  it('uses demo retention (THREE_MONTHS / 90 days) and a Retain removal policy on the flow-log group', () => {
    const stack = networkStack('demo');
    const template = Template.fromStack(stack);

    template.hasResource('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 90 },
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
  });

  it('differs between environments in flow-log retention and removal policy', () => {
    const devGroups = Template.fromStack(networkStack('dev')).findResources('AWS::Logs::LogGroup');
    const demoGroups = Template.fromStack(networkStack('demo')).findResources(
      'AWS::Logs::LogGroup',
    );

    const dev = Object.values(devGroups)[0];
    const demo = Object.values(demoGroups)[0];

    expect((dev?.Properties as { RetentionInDays: number }).RetentionInDays).toBe(30);
    expect((demo?.Properties as { RetentionInDays: number }).RetentionInDays).toBe(90);
    expect(dev?.DeletionPolicy).toBe('Delete');
    expect(demo?.DeletionPolicy).toBe('Retain');
  });

  it('synthesizes the IS-2 layout identically for the demo environment', () => {
    // The cost-conscious layout holds in both environments: one VPC, no NAT,
    // two gateway endpoints and the single no-ingress security group.
    const template = Template.fromStack(networkStack('demo'));

    template.resourceCountIs('AWS::EC2::VPC', 1);
    template.resourceCountIs('AWS::EC2::NatGateway', 0);
    template.resourceCountIs('AWS::EC2::VPCEndpoint', 2);
    template.resourceCountIs('AWS::EC2::SecurityGroup', 1);
    template.resourceCountIs('AWS::EC2::FlowLog', 1);
  });
});
