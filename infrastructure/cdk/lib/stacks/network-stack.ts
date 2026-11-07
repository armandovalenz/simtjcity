// `lib/stacks/network-stack.ts` — the Network_Stack (`SimTJ-<Env>-Network`).
//
// The VPC the Fargate simulation jobs run in, built for the cost-conscious
// IS-2 layout: two Availability Zones (from `SimtjStack.availabilityZones`, so
// synth never performs an AZ context lookup — mechanism 4), public subnets
// only, and no NAT gateway. The SUMO/network-prep/demand-build tasks reach AWS
// services through a public IP plus the S3 and DynamoDB gateway endpoints; they
// never accept inbound traffic. IS-2 deliberately avoids interface endpoints and
// NAT (about USD 70/month in the deploy region, measured from the bill) and accepts a
// public IP behind a no-ingress security group instead.
//
// The stack creates no Lambda function and needs no IAM statement from
// `PERMISSIONS`: the only role involved is the VPC flow-log delivery role, which
// the CDK `FlowLog` construct provisions and scopes to its own log group. The
// `taskSecurityGroup` is the single seam other stacks consume — the
// Simulation_Stack attaches it to every Fargate task (passed as a typed prop in
// `bin/app.ts`, never imported by name).
//
// Stack checklist (see tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Network` via `stackName`, typed props only,
// no `fromLookup`, no `tryGetContext`. The flow-log group follows `cfg.removal`.

import { RemovalPolicy } from 'aws-cdk-lib';
import {
  FlowLog,
  FlowLogDestination,
  FlowLogResourceType,
  FlowLogTrafficType,
  GatewayVpcEndpointAwsService,
  Peer,
  Port,
  SecurityGroup,
  SubnetType,
  Vpc,
  type IVpc,
} from 'aws-cdk-lib/aws-ec2';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** Props for the Network_Stack: only the shared frozen config (IS-2). */
export type NetworkStackProps = SimtjStackProps;

/**
 * The networking the Fargate simulation jobs run in (IS-2).
 *
 * Exposes `vpc` and `taskSecurityGroup` as typed construct references for the
 * Simulation_Stack; every cross-stack link in this app is a prop, not a
 * name-based import (1.5).
 */
export class NetworkStack extends SimtjStack {
  /** The job VPC: two AZs, public subnets only, no NAT (IS-2). */
  readonly vpc: IVpc;
  /** The security group every Fargate task uses: no ingress, egress 443 only (11.9). */
  readonly taskSecurityGroup: SecurityGroup;
  /** The log group VPC flow logs (REJECT traffic) are delivered to. */
  readonly flowLogGroup: LogGroup;

  constructor(scope: Construct, name: string, props: NetworkStackProps) {
    // `bin/app.ts` passes `p('Network')` = `SimTJ-<Env>-Network`, which is
    // exactly `stackName(env, 'Network')`; `SimtjStack` sets it as the stack
    // name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;

    // Two-AZ, public-subnet-only VPC. `availabilityZones` is overridden on
    // `SimtjStack` to two `Fn::Select` over `Fn::GetAZs`, so the subnet layout
    // spans two AZs without the synth-time AZ lookup a `maxAzs`/lookup would
    // trigger (Requirement 1 criterion 4, IS-2). `natGateways: 0` keeps the
    // design's no-NAT cost choice; a public subnet needs no NAT.
    const vpc = new Vpc(this, 'JobVpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'public',
          subnetType: SubnetType.PUBLIC,
          cidrMask: 24,
        },
      ],
      // Keep DNS on so the gateway endpoints and public-IP tasks resolve AWS
      // service hostnames.
      enableDnsHostnames: true,
      enableDnsSupport: true,
    });
    // CDK's `IVpc` declares `vpnGatewayId` as required, while the concrete `Vpc`
    // leaves it optional; under `exactOptionalPropertyTypes` that makes `Vpc`
    // not directly assignable to an `IVpc` parameter even though it implements
    // the interface at runtime. Narrow once to the interface the SG, flow log
    // and downstream stacks consume.
    this.vpc = vpc as IVpc;

    // The Fargate task security group: no ingress rule at all, and exactly one
    // egress rule — TCP 443 to anywhere — so tasks can reach S3, DynamoDB, ECR,
    // CloudWatch Logs and IoT over HTTPS, and nothing else (11.9, R-07).
    // `allowAllOutbound: false` removes CDK's default allow-all egress rule so
    // the single 443 rule is the only one.
    this.taskSecurityGroup = new SecurityGroup(this, 'TaskSecurityGroup', {
      vpc: this.vpc,
      description: 'SimTJ Fargate task security group: no ingress, egress 443 only (11.9).',
      allowAllOutbound: false,
    });
    this.taskSecurityGroup.addEgressRule(
      Peer.anyIpv4(),
      Port.tcp(443),
      'HTTPS egress to AWS service endpoints (11.9, R-07).',
    );

    // Gateway endpoints keep S3 and DynamoDB traffic on the AWS network and off
    // the public path (11.9); they are free and attach to the route tables of
    // the public subnets.
    this.vpc.addGatewayEndpoint('S3Endpoint', {
      service: GatewayVpcEndpointAwsService.S3,
    });
    this.vpc.addGatewayEndpoint('DynamoDbEndpoint', {
      service: GatewayVpcEndpointAwsService.DYNAMODB,
    });

    // VPC flow logs for REJECT traffic only, to a retention-bounded log group
    // that follows the Environment removal policy (IS-2). The `FlowLog`
    // construct creates and scopes its own delivery role, so this stack needs no
    // statement from `PERMISSIONS`.
    this.flowLogGroup = new LogGroup(this, 'FlowLogGroup', {
      // `retentionDays` is 30 in `dev` and 90 in `demo`, which map exactly to
      // the `ONE_MONTH` and `THREE_MONTHS` members of the retention enum.
      retention:
        config.observability.retentionDays === 90
          ? RetentionDays.THREE_MONTHS
          : RetentionDays.ONE_MONTH,
      removalPolicy:
        config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    new FlowLog(this, 'RejectFlowLog', {
      resourceType: FlowLogResourceType.fromVpc(this.vpc),
      trafficType: FlowLogTrafficType.REJECT,
      destination: FlowLogDestination.toCloudWatchLogs(this.flowLogGroup),
    });
  }
}
