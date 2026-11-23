// `lib/constructs/fargate-job.ts` — the reusable ECS Fargate (Linux ARM64 /
// Graviton) job construct behind the SUMO runner and the network-prep /
// demand-build jobs (design Simulation_Stack "FargateJob" rows; 11.6, 11.7,
// 5.8, 3.4, 3.5, IR-009, IR-010).
//
// `FargateJob` encapsulates, for one job id (`sumo` | `network-prep` |
// `demand-build`):
//
//  1. A `FargateTaskDefinition` whose `runtimePlatform` is `LINUX` / `ARM64`.
//     ARM64 is mandatory: Lambda and Fargate run on Graviton across this repo
//     (tech.md "locked stack"), so the container platform is never left to the
//     CDK default of x86_64. CPU and memory come from `InfraConfig.compute`
//     (`sumoCpu`/`sumoMemoryMiB` for `sumo`, `prepCpu`/`prepMemoryMiB` for the
//     two preparation jobs), where `loadConfig` has already rejected any pair
//     the Fargate task-size matrix forbids (5.8).
//  2. The container image, referenced by immutable digest from the job's ECR
//     repository: `<repo>@<digest>`, or `<repo>@UNSET` before an image is
//     pushed. `UNSET` is the placeholder digest the Requirement 15 deploy gates
//     reject, so a credential-free synth still succeeds with no image (11.7).
//  3. A task role and an execution role, one each (3.1). Neither role's data
//     statements are hand-rolled here: the owning stack renders them from
//     `PERMISSIONS` through `toPolicyStatements` for the `<job>-task` and
//     `<job>-execution` `RoleId`s and passes them in. The construct adds only
//     the execution role's write to *its own* log group — the standard
//     awslogs-driver grant, scoped to this job's group and nothing wider (3.5,
//     "logs on its log group only").
//  4. A log group named `/ecs/simtj-<env>-<job>` with this Environment's
//     retention (30 d dev / 90 d demo, 5.12), wired to the container through the
//     awslogs driver.
//
// The construct never reads CDK context or AWS at synth. It takes already-
// resolved statements and the resolved config, so the stack (task 8+) owns the
// `ArnContext` and the single reviewed source of every grant.

import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import type { IRepository } from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

import { ecrAuthTokenStatement } from './ecr-auth-token.js';
import type { Digest, InfraConfig } from '../config.js';
import { checkPhysicalName } from '../naming.js';
import type { JobId } from '../permissions.js';

/**
 * The CPU / memory pair for one job, taken from `InfraConfig.compute`. `sumo`
 * reads `sumoCpu`/`sumoMemoryMiB`; the two preparation jobs read
 * `prepCpu`/`prepMemoryMiB`. Both pairs are validated against the Fargate
 * task-size matrix in `loadConfig` (5.8), so they are safe to pass straight to
 * the task definition.
 */
function computeFor(job: JobId, config: InfraConfig): { cpu: number; memoryMiB: number } {
  if (job === 'sumo') {
    return { cpu: config.compute.sumoCpu, memoryMiB: config.compute.sumoMemoryMiB };
  }
  // network-prep and demand-build share the preparation task size (IR-009, IR-010).
  return { cpu: config.compute.prepCpu, memoryMiB: config.compute.prepMemoryMiB };
}

/** Props for a `FargateJob` (one job id's task definition, roles and log group). */
export interface FargateJobProps {
  /** The frozen configuration produced by `loadConfig`; shared, never mutated. */
  readonly config: InfraConfig;
  /** Which job this is; selects the CPU/memory pair and names the resources. */
  readonly job: JobId;
  /** The ECR repository the image is pulled from. */
  readonly repository: IRepository;
  /**
   * The immutable image digest, `sha256:<64 hex>` or the `UNSET` placeholder.
   * Resolved from `sumoImageDigest` (the SUMO image also backs the two
   * preparation jobs, design "same image"). `UNSET` is rejected by the deploy
   * gates but synthesizes cleanly (11.7).
   */
  readonly imageDigest: Digest;
  /**
   * The task-role statements rendered from `PERMISSIONS` for the `<job>-task`
   * `RoleId` via `toPolicyStatements`. Built by the owning stack — never
   * hand-rolled here (3.1).
   */
  readonly taskStatements: readonly iam.PolicyStatement[];
  /**
   * The execution-role statements rendered from `PERMISSIONS` for the
   * `<job>-execution` `RoleId` (ECR pull on this job's repository, 3.5). The
   * construct adds the own-log-group write on top; that is the only statement it
   * contributes.
   */
  readonly executionStatements: readonly iam.PolicyStatement[];
  /**
   * The container command override: `['prepare-network']` for `network-prep`,
   * `['build-demand']` for `demand-build` (design, entrypoints agreed with
   * `simulation-agent`). Omitted for `sumo`, which uses the image entrypoint.
   */
  readonly command?: readonly string[];
  /**
   * Plain container environment variables: resource NAMES and parameter paths
   * only, never a secret (10.5). SR-07 (sumo), IR-009 / IR-010 (prep jobs).
   */
  readonly environment?: Readonly<Record<string, string>>;
  /**
   * Seconds ECS waits between `SIGTERM` and `SIGKILL` (SR-07, 6.8). Fargate
   * allows 0 to 120. Omitted keeps the ECS default of 30 s.
   */
  readonly stopTimeoutSeconds?: number;
}

/**
 * One Fargate job: an ARM64 task definition, its own task and execution roles,
 * its container image referenced by digest, and its own retained-by-env log
 * group. Consumed by the Simulation_Stack to build the SUMO, network-prep and
 * demand-build jobs; each `JobStateMachine` drives one of these through
 * `ecs:runTask.sync` (task 7.5).
 */
export class FargateJob extends Construct {
  /** The ARM64 Fargate task definition. */
  readonly taskDefinition: ecs.FargateTaskDefinition;
  /** The task role (data access from `PERMISSIONS`). */
  readonly taskRole: iam.Role;
  /** The execution role (ECR pull + own log-group write only). */
  readonly executionRole: iam.Role;
  /** This job's log group, with Environment retention. */
  readonly logGroup: logs.LogGroup;
  /** The single application container in the task definition. */
  readonly container: ecs.ContainerDefinition;

  constructor(scope: Construct, id: string, props: FargateJobProps) {
    super(scope, id);

    const { config, job, repository, imageDigest } = props;
    const prefix = config.lowerPrefix; // `simtj-dev-` / `simtj-demo-`
    const { cpu, memoryMiB } = computeFor(job, config);

    // One task role and one execution role, each assumable only by ECS tasks
    // (3.1). Data statements come from the caller (rendered from PERMISSIONS);
    // the construct adds nothing to the task role and only the own-log-group
    // write to the execution role.
    //
    // Both roles carry the physical name `SimTJ-<Env>-<job>-{task,execution}-role`.
    // The state machine's `iam:PassRole` grant (PERMISSIONS `{ kind: 'role' }`)
    // is rendered from that name; with CloudFormation-generated names the grant
    // matched no role and every `ecs:RunTask` failed with AccessDenied.
    this.taskRole = new iam.Role(this, 'TaskRole', {
      roleName: checkPhysicalName('mixedCase', `${config.envPrefix}${job}-task-role`, config.env),
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: `SimTJ ${config.env} ${job} task role`,
    });
    for (const statement of props.taskStatements) {
      this.taskRole.addToPolicy(statement);
    }

    this.executionRole = new iam.Role(this, 'ExecutionRole', {
      roleName: checkPhysicalName(
        'mixedCase',
        `${config.envPrefix}${job}-execution-role`,
        config.env,
      ),
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: `SimTJ ${config.env} ${job} execution role`,
    });
    for (const statement of props.executionStatements) {
      this.executionRole.addToPolicy(statement);
    }
    // The registry authorization token has no resource form (`Resource: "*"`);
    // ECS needs it to pull the image. BatchGetImage / GetDownloadUrlForLayer
    // stay repository-scoped in the `<job>-execution` PERMISSIONS entry.
    this.executionRole.addToPolicy(ecrAuthTokenStatement());

    // The job's log group, retained for this Environment's window (5.12). The
    // group is destroyed with the stack in dev and retained in demo, matching
    // the stateful removal policy so a torn-down dev stack leaves nothing.
    this.logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: `/ecs/${prefix}${job}`,
      retention:
        config.observability.retentionDays === 90
          ? logs.RetentionDays.THREE_MONTHS
          : logs.RetentionDays.ONE_MONTH,
      removalPolicy:
        config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // The ARM64 task definition. `runtimePlatform` LINUX/ARM64 is mandatory
    // (11.6, tech.md). CPU and memory are the validated pair from config (5.8).
    // The roles are supplied explicitly so CDK adds no managed-policy grants.
    this.taskDefinition = new ecs.FargateTaskDefinition(this, 'TaskDef', {
      family: `${prefix}${job}`,
      cpu,
      memoryLimitMiB: memoryMiB,
      runtimePlatform: {
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
      },
      taskRole: this.taskRole,
      executionRole: this.executionRole,
    });

    // The container image by immutable digest: `<repo>@sha256:...` or the
    // `<repo>@UNSET` placeholder before an image is pushed (11.7). The awslogs
    // driver writes to this job's own log group.
    //
    // `repositoryUriForDigest` always joins the reference with `@`, so both a
    // real digest and the `UNSET` placeholder render as `<repo>@<digest>` — the
    // exact image reference the design prescribes. (`fromEcrRepository` would
    // instead fall back to the `:UNSET` tag form, which is not the design
    // reference and would not be a digest pin.) The image is wired through
    // `fromRegistry` because the execution role's ECR pull grant is supplied
    // from `PERMISSIONS` (the `<job>-execution` entry, 3.5); the construct must
    // not let CDK add its own, unreviewed, pull grant on top.
    this.container = this.taskDefinition.addContainer('App', {
      image: ecs.ContainerImage.fromRegistry(repository.repositoryUriForDigest(imageDigest)),
      logging: ecs.LogDriver.awsLogs({ streamPrefix: job, logGroup: this.logGroup }),
      ...(props.command !== undefined ? { command: [...props.command] } : {}),
      ...(props.environment !== undefined ? { environment: { ...props.environment } } : {}),
      ...(props.stopTimeoutSeconds !== undefined
        ? { stopTimeout: Duration.seconds(props.stopTimeoutSeconds) }
        : {}),
    });
  }
}
