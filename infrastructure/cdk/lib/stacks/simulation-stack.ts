// `lib/stacks/simulation-stack.ts` — the Simulation_Stack (`SimTJ-<Env>-Simulation`).
//
// The run-lifecycle compute plane (design "Simulation_Stack", IS-4; Requirement
// 11 run lifecycle, Requirements 4/5 compute). This task (14.1) builds the
// stateless foundation the run / NetworkPrep / DemandBuild state machines
// (14.2) stand on:
//
//  - The SUMO ECR repository `simtj-<env>-sumo-runner`: immutable tags, scan on
//    push, a lifecycle rule that keeps the 10 most recent images (11.8, 5.13).
//    The one image backs all three Fargate jobs (design "same image").
//  - The ECS cluster `SimTJ-<Env>-Sim`, Fargate capacity only (11.6). Its
//    physical name is fixed so it matches `ArnContext.names.simClusterName`,
//    which the state-machine `ecs:RunTask` / `ecs:StopTask` grants (14.2) render
//    against (`SIM_CLUSTER_ARN_SENTINEL`, 3.6).
//  - Three `FargateJob`s on ARM64 — `sumo`, `network-prep` (`prepare-network`,
//    `prepCpu`/`prepMemoryMiB`) and `demand-build` (`build-demand`) — each with
//    its own task and execution roles rendered from `PERMISSIONS` through
//    `toPolicyStatements` (3.1, 3.4, 3.5, 11.6, 11.7, 5.8, IR-009, IR-010). The
//    tasks run in the Network_Stack VPC behind the no-ingress task security
//    group (11.9); the state machines attach the VPC/SG in the `runTask`
//    network configuration (14.2), so the task definitions themselves carry no
//    networking.
//  - The simulation lifecycle `ComponentFunction`s per the design function
//    inventory (5.9, 7.2, 19.4): `run-create` (reserved concurrency
//    `maxConcurrentRuns`), `run-read`, `run-cancel`, `run-validator`,
//    `run-finalizer`, `run-failure-handler`, `run-reconciler` from
//    `services/simulation/dist/<id>`, plus the two prep-failure handlers
//    `network-prep-failure`, `demand-build-failure` from `services/api/dist/<id>`
//    (Cross-spec gap G-03). Each is built from `PERMISSIONS` for its
//    `ComponentId` against the stack's real `ArnContext`.
//
// WHAT 14.2 NEEDS, AND THE CLEAN SEAM. This task deliberately does NOT create
// the three `JobStateMachine`s or the reconciler EventBridge rule. It exposes
// exactly what 14.2 consumes: the three `FargateJob`s (`jobs`), the `cluster`,
// the lifecycle `functions` (keyed and as a flat list), and the resolved
// `ArnResourceNames` / `ArnContext` builder so the state-machine roles resolve
// the same cluster name, task-definition families and function names this stack
// built. Nothing here references a machine, so 14.2 adds them without touching
// this file's constructs.
//
// ARN CONTEXT. The stack builds one `ArnContext` from its real constructed
// resources and reuses it for every function and every job role, so one
// Environment's statements never name another's resource (Property 13, 8.6).
// The `ComponentFunction` construct overrides `ownLogGroupArn` per function with
// the log group it creates, so no entry can leak another role's log group. The
// `ecrRepoName` accessor maps the `sumo` repo id to the real
// `simtj-<env>-sumo-runner` name so the job execution roles' ECR-pull ARNs match
// the repository this stack creates.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Simulation` via the `p()` helper in
// `bin/app.ts`, `ownerSpec` `simulation-lifecycle`, typed construct props only,
// every IAM statement from `PERMISSIONS`. The SUMO ECR repository is a stateful
// artifact and follows `cfg.removal`: `RETAIN` in `demo`, `DESTROY` (emptied) in
// `dev`.

import { ArnFormat, Duration, Stack } from 'aws-cdk-lib';
import type { ITableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { SubnetType, type ISecurityGroup, type IVpc } from 'aws-cdk-lib/aws-ec2';
import type { IRepository } from 'aws-cdk-lib/aws-ecr';
import { Cluster, type ICluster } from 'aws-cdk-lib/aws-ecs';
import { Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

import type { InfraConfig } from '../config.js';
import type { LimitsHandle } from './cost-stack.js';
import { ComponentFunction } from '../constructs/component-function.js';
import { FargateJob } from '../constructs/fargate-job.js';
import { JobStateMachine } from '../constructs/job-state-machine.js';
import { checkPhysicalName } from '../naming.js';
import {
  type ArnContext,
  type ArnResourceNames,
  type JobId,
  PERMISSIONS,
  type PermissionEntry,
  type RepoId,
  type RoleId,
  type RoleRef,
  toPolicyStatements,
} from '../permissions.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

import type { ComponentId } from '../limits.js';
import { PROJECT_ITEMS_INDEX_NAME } from '../table-schema.js';

/** SUMO container `stopTimeout`: time between SIGTERM and SIGKILL (SR-07, 6.8). */
const SUMO_STOP_TIMEOUT_SECONDS = 30;

/**
 * The physical ECR repository name for the SUMO image: `simtj-<env>-sumo-runner`
 * (design "ECR `simtj-<env>-sumo-runner`"). The `sumo` `RepoId` maps to the
 * `sumo-runner` suffix, so `ArnContext.ecrRepoName('sumo')` returns the same
 * name the `Repository` is created with and the job execution roles' ECR-pull
 * ARNs match (3.5).
 */
const SUMO_REPO_SUFFIX = 'sumo-runner' as const;

/**
 * The simulation lifecycle Lambda components (design "Function inventory"). The
 * first seven ship from `services/simulation`; the two prep-failure handlers
 * ship from `services/api` (Cross-spec gap G-03). `run-create` carries reserved
 * concurrency `maxConcurrentRuns` (5.9); every other function is default.
 */
const SIMULATION_FUNCTION_IDS = [
  'run-create',
  'run-read',
  'run-cancel',
  'run-validator',
  'run-finalizer',
  'run-failure-handler',
  'run-reconciler',
] as const satisfies readonly ComponentId[];

/** Finalizer Lambda timeout. Below `RUN_FINALIZER_STATE_TIMEOUT_SECONDS`. */
const RUN_FINALIZER_TIMEOUT_SECONDS = 300;
/**
 * Task `TimeoutSeconds` of the `RunFinalizer` state: the Lambda timeout plus
 * 30 s of invoke overhead, so the Lambda times out before the state does.
 */
const RUN_FINALIZER_STATE_TIMEOUT_SECONDS = RUN_FINALIZER_TIMEOUT_SECONDS + 30;
/** Failure handler Lambda timeout. Below its state's `TimeoutSeconds`. */
const RUN_FAILURE_HANDLER_TIMEOUT_SECONDS = 60;
const RUN_FAILURE_HANDLER_STATE_TIMEOUT_SECONDS = RUN_FAILURE_HANDLER_TIMEOUT_SECONDS + 30;

/**
 * Non-default limits for state-machine-invoked run functions. `run-finalizer`
 * lists and checksums every object under the run outputs prefix (one
 * `trajectories-*.json.gz` chunk per ~600 KiB plus metrics and tripinfo), so it
 * needs far more than the 128 MB / 29 s defaults (run-01m7s8z2xazs3h6yfc0rtfae1f
 * timed out at 29 s with 127 of 128 MB used on a 32 MiB output). A run may last
 * up to `maxRunDurationSeconds` (7 200 s default), so outputs can be several
 * times larger. First successful cloud run run-01m7sambxpwyqr9e8vaypj23m5 measured
 * 52.3 s and 350 MB of 1024 MB on 58 outputs / 32.3 MiB. The work (streaming
 * SHA-256, gunzip, parse of 50 trajectory chunks) is CPU-bound and Lambda CPU
 * scales with memory (~1 vCPU at 1769 MB), so memory is 2048 MB to shorten
 * finalization. `run-failure-handler` only stops a task and writes DynamoDB, but
 * is also not behind API Gateway and had the same 29 s cap.
 */
const RUN_LIFECYCLE_LIMITS: Partial<
  Record<SimulationFunctionId, { readonly memoryMiB: number; readonly timeoutSeconds: number }>
> = {
  'run-finalizer': { memoryMiB: 2048, timeoutSeconds: RUN_FINALIZER_TIMEOUT_SECONDS },
  'run-failure-handler': { memoryMiB: 256, timeoutSeconds: RUN_FAILURE_HANDLER_TIMEOUT_SECONDS },
};

const PREP_FAILURE_FUNCTION_IDS = [
  'network-prep-failure',
  'demand-build-failure',
] as const satisfies readonly ComponentId[];
/**
 * The Default_Demand_Trigger (D-15, IR-037): ships from `services/api`, is invoked by the
 * NetworkPrep machine after the preparation task succeeds, and starts the DemandBuild machine.
 * It runs a whole default-demand job, so it gets a longer timeout than the 29 s route ceiling.
 */
const DEFAULT_DEMAND_TRIGGER_ID = 'default-demand-trigger' as const satisfies ComponentId;
const DEFAULT_DEMAND_TRIGGER_TIMEOUT_SECONDS = 60;

/** Every lifecycle `ComponentId` this stack builds, keyed by id for 14.2. */
type SimulationFunctionId =
  | (typeof SIMULATION_FUNCTION_IDS)[number]
  | (typeof PREP_FAILURE_FUNCTION_IDS)[number]
  | typeof DEFAULT_DEMAND_TRIGGER_ID;

/** The three Fargate jobs this stack builds, keyed by job id for 14.2. */
export interface SimulationJobs {
  readonly sumo: FargateJob;
  readonly networkPrep: FargateJob;
  readonly demandBuild: FargateJob;
}

/**
 * Props for the Simulation_Stack: the shared config plus the typed cross-stack
 * references the compute plane needs. The VPC and the task security group come
 * from the Network_Stack, the Artifact_Bucket from the Storage_Stack, the two
 * tables from the Metadata_Stack and the Limits_Parameter handle from the
 * Cost_Stack. No Auth or Agents reference is needed: no simulation function
 * touches the user pool or a product-agent runtime.
 */
export interface SimulationStackProps extends SimtjStackProps {
  /** The job VPC (Network_Stack); the state machines place tasks in it (14.2). */
  readonly vpc: IVpc;
  /** The no-ingress Fargate task security group (Network_Stack, 11.9). */
  readonly taskSecurityGroup: ISecurityGroup;
  /** The Artifact_Bucket for all bulk data (Storage_Stack). */
  readonly artifactBucket: IBucket;
  /** The Projects_Table (Metadata_Stack). */
  readonly projectsTable: ITableV2;
  /** The Simulations_Table (Metadata_Stack). */
  readonly simulationsTable: ITableV2;
  /** The Limits_Parameter handle (Cost_Stack); passed through for 14.2 wiring. */
  readonly limits: LimitsHandle;
  /** The SUMO image repository `simtj-<env>-sumo-runner` (Images_Stack, IS-6). */
  readonly sumoRepository: IRepository;
  /**
   * The account's IoT Core `iot:Data-ATS` endpoint address (Realtime_Stack
   * `iotEndpointAddress`, a deploy-time token). It becomes `IOT_DATA_ENDPOINT`
   * on the run functions and the SUMO task so run status and bounded telemetry
   * publish over the IoT data plane (SR-08, IR-013).
   */
  readonly iotDataEndpoint: string;
}

/**
 * The run-lifecycle compute plane (design "Simulation_Stack", IS-4). This task
 * (14.1) builds the SUMO ECR repository, the ECS cluster, the three ARM64
 * Fargate jobs and the simulation lifecycle Lambda functions, and exposes the
 * typed references the state machines and reconciler rule (14.2) consume. It
 * creates no state machine and no EventBridge rule — that is 14.2.
 */
export class SimulationStack extends SimtjStack {
  /** The SUMO image repository `simtj-<env>-sumo-runner` (11.8, 5.13). */
  readonly sumoRepository: IRepository;
  /** The Fargate cluster `SimTJ-<Env>-Sim` (11.6). */
  readonly cluster: ICluster;
  /** The three ARM64 Fargate jobs, keyed by job id (14.2 drives each one). */
  readonly jobs: SimulationJobs;
  /** The simulation lifecycle functions, keyed by component id (14.2). */
  readonly functionsById: Readonly<Record<SimulationFunctionId, ComponentFunction>>;
  /** The run lifecycle functions only (the seven from `services/simulation`). */
  readonly runFunctions: readonly ComponentFunction[];
  /** Every lifecycle function this stack owns, as a flat list (Observability). */
  readonly functions: readonly ComponentFunction[];
  /**
   * The resolved Environment ARN resource names this stack's resources produce.
   * 14.2 renders the state-machine roles against the same names (the cluster
   * name, the task-definition families and the function names), so the
   * `ecs:RunTask` / `iam:PassRole` / `lambda:InvokeFunction` grants resolve to
   * exactly the resources created here.
   */
  readonly arnResourceNames: ArnResourceNames;

  /**
   * The run state machine `SimTJ-<Env>-Run` (STANDARD). The Api_Stack (task 17)
   * injects its ARN into `run-create`'s environment so the route can
   * `StartExecution`; exposed here as the authoritative reference.
   */
  readonly runStateMachine: JobStateMachine;
  /** The network-preparation state machine `SimTJ-<Env>-NetworkPrep` (STANDARD). */
  readonly networkPrepStateMachine: JobStateMachine;
  /** The demand-build state machine `SimTJ-<Env>-DemandBuild` (STANDARD). */
  readonly demandBuildStateMachine: JobStateMachine;

  /** The physical cluster name, fixed so it matches `simClusterName` (3.6). */
  private readonly clusterName: string;

  constructor(scope: Construct, name: string, props: SimulationStackProps) {
    // `bin/app.ts` passes `p('Simulation')` = `SimTJ-<Env>-Simulation`;
    // `SimtjStack` sets it as the stack name and asserts the `SimTJ-` prefix.
    super(scope, name as StackName, props);
    const { config } = props;

    // 1. SUMO ECR repository --------------------------------------------------
    //
    // Owned by the Images_Stack (IS-6) and passed in as a typed prop; this stack
    // only reads it (pull grants are rendered from `PERMISSIONS` by name).
    this.sumoRepository = props.sumoRepository;

    // 2. ECS cluster ----------------------------------------------------------
    //
    // `SimTJ-<Env>-Sim`, Fargate capacity providers only (11.6). The physical
    // name is fixed and reused in the ArnContext below so the state-machine
    // `ecs:RunTask` / `ecs:StopTask` grants (14.2, 3.6) resolve the sentinel to
    // this exact cluster ARN. The cluster lives in the Network_Stack VPC.
    this.clusterName = checkPhysicalName('mixedCase', `${config.envPrefix}Sim`, config.env);
    const cluster = new Cluster(this, 'SimCluster', {
      clusterName: this.clusterName,
      vpc: props.vpc,
      // No EC2 capacity, no Cloud Map namespace: Fargate-only (11.6).
      enableFargateCapacityProviders: true,
    });
    // CDK's concrete `Cluster` leaves `defaultCloudMapNamespace` optional while
    // `ICluster` declares it required; under `exactOptionalPropertyTypes` that
    // blocks a direct assignment even though `Cluster` implements the interface
    // at runtime. Narrow once to the interface downstream code (and 14.2)
    // consumes (same pattern as the Network_Stack's `Vpc as IVpc`).
    this.cluster = cluster as ICluster;

    // 3. The shared ArnContext ------------------------------------------------
    //
    // One context, built from the real constructed resources, rendered for every
    // function role and every job role. `ownLogGroupArn` is overridden per
    // function by `ComponentFunction`; the job roles do not read it.
    const arnContext = this.buildArnContext(config, props);
    this.arnResourceNames = arnContext.names;

    // 4. Fargate jobs ---------------------------------------------------------
    //
    // Three ARM64 jobs on the one SUMO image, each with its own task/execution
    // roles rendered from PERMISSIONS. `network-prep` and `demand-build` carry
    // the entrypoint command the simulation-agent agreed; `sumo` uses the image
    // entrypoint. The jobs are created but not wired to a state machine here.
    this.jobs = {
      // SR-07: command `run`, `stopTimeout` 30 s so SIGTERM has time to flush a
      // partial result (6.8), and the three names the runner requires. The
      // ephemeral storage stays at the Fargate default (20 GiB) until the Zona
      // Río measurement names a size (services/simulation/MEASUREMENTS.md).
      sumo: this.buildJob('sumo', arnContext, config, {
        command: ['run'],
        stopTimeoutSeconds: SUMO_STOP_TIMEOUT_SECONDS,
        environment: {
          ARTIFACT_BUCKET: props.artifactBucket.bucketName,
          SIMULATIONS_TABLE: props.simulationsTable.tableName,
          SIMTJ_ENV: config.env,
          IOT_DATA_ENDPOINT: props.iotDataEndpoint,
        },
      }),
      networkPrep: this.buildJob('network-prep', arnContext, config, {
        command: ['prepare-network'],
        environment: {
          ARTIFACT_BUCKET: props.artifactBucket.bucketName,
          PROJECTS_TABLE: props.projectsTable.tableName,
          // IR-009: simtj_geoprep reads maxNetworkEdges and maxPreparationSeconds under this prefix.
          LIMITS_PARAMETER_PREFIX: this.limitsPrefix(),
          // IR-044: both or neither (config rejects exactly one); the task exits 2 on one alone.
          ...(config.transitCatalogVersion !== undefined &&
          config.transitStopCatalogVersion !== undefined
            ? {
                TRANSIT_CATALOG_VERSION: config.transitCatalogVersion,
                TRANSIT_STOP_CATALOG_VERSION: config.transitStopCatalogVersion,
              }
            : {}),
        },
      }),
      demandBuild: this.buildJob('demand-build', arnContext, config, {
        command: ['build-demand'],
        environment: {
          ARTIFACT_BUCKET: props.artifactBucket.bucketName,
          PROJECTS_TABLE: props.projectsTable.tableName,
          // X-02: the builder reads its four limits under this prefix.
          LIMITS_PARAMETER_PREFIX: this.limitsPrefix(),
        },
      }),
    };

    // 5. Simulation lifecycle functions --------------------------------------
    //
    // Seven run functions from `services/simulation` and two prep-failure
    // handlers from `services/api`. Each is a `ComponentFunction` built from
    // PERMISSIONS for its ComponentId against the shared ArnContext.
    const byId: Partial<Record<SimulationFunctionId, ComponentFunction>> = {};

    for (const id of SIMULATION_FUNCTION_IDS) {
      byId[id] = new ComponentFunction(this, functionConstructId(id), {
        config,
        arnContext,
        componentId: id,
        codeDir: this.serviceDist('simulation', id),
        handler: 'index.handler',
        runtime: 'nodejs24.x',
        // Run lifecycle functions default to the API Gateway budget (29 s).
        // `run-finalizer` and `run-failure-handler` run inside the state
        // machine, not behind a route, and get their own limits (see
        // RUN_LIFECYCLE_LIMITS).
        timeoutSeconds: RUN_LIFECYCLE_LIMITS[id]?.timeoutSeconds ?? 29,
        ...(RUN_LIFECYCLE_LIMITS[id] !== undefined
          ? { memoryMiB: RUN_LIFECYCLE_LIMITS[id].memoryMiB }
          : {}),
        environment: this.functionEnvironment(id, config, props),
        // `run-create` caps concurrent executions at `maxConcurrentRuns` (5.9).
        ...(id === 'run-create' ? { reservedConcurrency: config.limits.maxConcurrentRuns } : {}),
      });
    }

    for (const id of PREP_FAILURE_FUNCTION_IDS) {
      byId[id] = new ComponentFunction(this, functionConstructId(id), {
        config,
        arnContext,
        componentId: id,
        codeDir: this.serviceDist('api', id),
        handler: 'index.handler',
        runtime: 'nodejs24.x',
        timeoutSeconds: 29,
        environment: this.functionEnvironment(id, config, props),
      });
    }

    byId[DEFAULT_DEMAND_TRIGGER_ID] = new ComponentFunction(
      this,
      functionConstructId(DEFAULT_DEMAND_TRIGGER_ID),
      {
        config,
        arnContext,
        componentId: DEFAULT_DEMAND_TRIGGER_ID,
        codeDir: this.serviceDist('api', DEFAULT_DEMAND_TRIGGER_ID),
        handler: 'index.handler',
        runtime: 'nodejs24.x',
        timeoutSeconds: DEFAULT_DEMAND_TRIGGER_TIMEOUT_SECONDS,
        environment: this.functionEnvironment(DEFAULT_DEMAND_TRIGGER_ID, config, props),
      },
    );
    this.functionsById = byId as Record<SimulationFunctionId, ComponentFunction>;
    this.runFunctions = SIMULATION_FUNCTION_IDS.map((id) => this.functionsById[id]);
    this.functions = [
      ...SIMULATION_FUNCTION_IDS,
      ...PREP_FAILURE_FUNCTION_IDS,
      DEFAULT_DEMAND_TRIGGER_ID,
    ].map((id) => this.functionsById[id]);

    // 6. State machines -------------------------------------------------------
    //
    // The three Standard `JobStateMachine`s (design "Simulation_Stack"
    // state-machine rows; 4.2–4.5, 11.1–11.5, 11.10). Each is built from plain
    // ASL `States` the stack renders here, with a role rendered from PERMISSIONS
    // for the machine's `RoleId`. The run machine passes its `validationState`
    // (`RunFinalizer`) so the construct runs `findValidationBypass` at synth and
    // fails the build if any path reaches a `SUCCEEDED` write without the
    // finalizer (11.4).
    //
    // The ECS `runTask.sync` steps target this.cluster and this.jobs through the
    // resolved ArnContext names (the same cluster name, task-definition families
    // and function names the role grants resolve against), and place tasks in
    // the Network_Stack public subnets behind the no-ingress task SG (11.9).
    const subnetIds = props.vpc.selectSubnets({ subnetType: SubnetType.PUBLIC }).subnetIds;
    const networkConfiguration = {
      AwsvpcConfiguration: {
        Subnets: subnetIds,
        SecurityGroups: [props.taskSecurityGroup.securityGroupId],
        // Public-subnet tasks reach AWS over a public IP (IS-2, no NAT).
        AssignPublicIp: 'ENABLED',
      },
    };

    this.runStateMachine = new JobStateMachine(this, 'RunMachine', {
      config,
      machine: 'run',
      stateMachineName: stateMachineName(config, 'run'),
      roleStatements: toPolicyStatements(this.roleEntries('run-machine'), arnContext),
      states: this.buildRunStates(config, networkConfiguration),
      startAt: 'RunValidator',
      // Machine timeout = task timeout + 600 (5.7).
      machineTimeoutSeconds: config.compute.runTaskTimeoutSeconds + 600,
      // The finalizer is the only SUCCEEDED writer; the construct proves no
      // bypassing path exists at synth (11.4).
      validationState: 'RunFinalizer',
    });

    this.networkPrepStateMachine = new JobStateMachine(this, 'NetworkPrepMachine', {
      config,
      machine: 'networkPrep',
      stateMachineName: stateMachineName(config, 'networkPrep'),
      roleStatements: toPolicyStatements(this.roleEntries('network-prep-machine'), arnContext),
      states: this.buildJobStates(
        'network-prep',
        'network-prep-failure',
        config.limits.maxPreparationSeconds,
        networkConfiguration,
        DEFAULT_DEMAND_TRIGGER_ID,
      ),
      startAt: 'PrepTask',
      // The two job machines: task timeout from the limit, machine timeout + 300.
      machineTimeoutSeconds: config.limits.maxPreparationSeconds + 300,
      // No SUCCEEDED write, so no validation gate (design "two job machines").
    });

    this.demandBuildStateMachine = new JobStateMachine(this, 'DemandBuildMachine', {
      config,
      machine: 'demandBuild',
      stateMachineName: stateMachineName(config, 'demandBuild'),
      roleStatements: toPolicyStatements(this.roleEntries('demand-build-machine'), arnContext),
      states: this.buildJobStates(
        'demand-build',
        'demand-build-failure',
        config.limits.maxDemandBuildSeconds,
        networkConfiguration,
      ),
      startAt: 'BuildTask',
      machineTimeoutSeconds: config.limits.maxDemandBuildSeconds + 300,
    });

    // 7. Run reconciler EventBridge rule --------------------------------------
    //
    // `SimTJ-<Env>-RunStatusChange` (design): a rule on Step Functions execution
    // status changes of the run machine (terminal `FAILED`, `TIMED_OUT`,
    // `ABORTED`) that invokes `run-reconciler` so a run whose machine ended
    // abnormally is reconciled against its record (11.x). A dead-letter queue
    // (SSE, TLS-only) captures events the target could not accept.
    const reconcilerDlq = new Queue(this, 'RunReconcilerDlq', {
      queueName: `${config.envPrefix}RunReconcilerDlq`,
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
    });
    new Rule(this, 'RunStatusChangeRule', {
      ruleName: `${config.envPrefix}RunStatusChange`,
      description:
        'Invoke run-reconciler when the run state machine ends FAILED, TIMED_OUT or ABORTED (11.x).',
      eventPattern: {
        source: ['aws.states'],
        detailType: ['Step Functions Execution Status Change'],
        detail: {
          stateMachineArn: [this.runStateMachine.stateMachine.stateMachineArn],
          status: ['FAILED', 'TIMED_OUT', 'ABORTED'],
        },
      },
      targets: [
        new LambdaFunction(this.functionsById['run-reconciler'].fn, {
          deadLetterQueue: reconcilerDlq,
        }),
      ],
    });
  }

  /**
   * Build one `FargateJob`: render its `<job>-task` and `<job>-execution` role
   * statements from `PERMISSIONS` and hand them to the construct along with the
   * SUMO repository and image digest. The construct owns the ARM64 task
   * definition, the two roles and the log group (3.1, 3.4, 3.5, 11.6, 11.7).
   */
  private buildJob(
    job: JobId,
    arnContext: ArnContext,
    config: InfraConfig,
    options: {
      readonly command?: readonly string[];
      readonly environment?: Readonly<Record<string, string>>;
      readonly stopTimeoutSeconds?: number;
    } = {},
  ): FargateJob {
    const taskRoleId = `${job}-task` as RoleId;
    const executionRoleId = `${job}-execution` as RoleId;
    return new FargateJob(this, jobConstructId(job), {
      config,
      job,
      repository: this.sumoRepository,
      imageDigest: config.images.sumo,
      taskStatements: toPolicyStatements(this.roleEntries(taskRoleId), arnContext),
      executionStatements: toPolicyStatements(this.roleEntries(executionRoleId), arnContext),
      ...(options.command !== undefined ? { command: options.command } : {}),
      ...(options.environment !== undefined ? { environment: options.environment } : {}),
      ...(options.stopTimeoutSeconds !== undefined
        ? { stopTimeoutSeconds: options.stopTimeoutSeconds }
        : {}),
    });
  }

  /** The `PERMISSIONS` entries owned by one role id. */
  private roleEntries(roleId: RoleId): PermissionEntry[] {
    return PERMISSIONS.filter((entry) => entry.component === roleId);
  }

  /**
   * The run machine `States` map (design "run machine definition"): `RunValidator`
   * → `SumoTask` → `RunFinalizer` → `Done`, with every Task/Lambda step catching
   * `States.ALL` → `FailureHandler` → `Failed` (4.3). Each state carries a
   * `simtj:writes=` Comment so `findValidationBypass` can reason over the
   * synthesized ASL (11.4); `RunFinalizer` is the only `SUCCEEDED` writer.
   *
   * `SumoTask` is an `ecs:runTask.sync` step targeting this.cluster and the SUMO
   * task definition, FARGATE launch type, the Network_Stack public-subnet /
   * no-ingress-SG network configuration, the container environment overrides the
   * design fixes (exactly `RUN_ID`, `CORRELATION_ID`, `RUN_INPUT_MANIFEST_KEY`,
   * `OUTPUT_PREFIX`, `MAX_RUNTIME_SECONDS` from `$.…`), the `simtj:runId` /
   * `simtj:correlationId` tags with `PropagateTags: TASK_DEFINITION`, and the
   * task `TimeoutSeconds` = `runTaskTimeoutSeconds` (4.3, 4.4, 5.7).
   */
  private buildRunStates(
    config: InfraConfig,
    networkConfiguration: Record<string, unknown>,
  ): Record<string, unknown> {
    const containerName = this.jobs.sumo.container.containerName;
    // 6.1: the Lambda steps retry only the three transient Lambda errors.
    const lambdaRetry = [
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
    ];
    const toFailureHandler = [
      { ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'FailureHandler' },
    ];
    return {
      RunValidator: {
        Type: 'Task',
        Resource: 'arn:aws:states:::lambda:invoke',
        Comment: 'simtj:writes=VALIDATING,QUEUED,FAILED',
        Parameters: {
          FunctionName: this.functionsById['run-validator'].fn.functionArn,
          // The handlers parse the whole state input (`parseStateInput`).
          'Payload.$': '$',
        },
        // The handler returns `{ validation: { status } }`; keep only the status
        // so the Choice reads `$.validation.status` (SR-01, SL-4).
        ResultSelector: { 'status.$': '$.Payload.validation.status' },
        ResultPath: '$.validation',
        Retry: lambdaRetry,
        Next: 'IsQueued',
        Catch: toFailureHandler,
      },
      IsQueued: {
        Type: 'Choice',
        Comment: 'simtj:writes=',
        Choices: [{ Variable: '$.validation.status', StringEquals: 'QUEUED', Next: 'SumoTask' }],
        // The validator already wrote FAILED or CANCELLED: nothing left to run.
        Default: 'Done',
      },
      SumoTask: {
        Type: 'Task',
        Resource: 'arn:aws:states:::ecs:runTask.sync',
        Comment: 'simtj:writes=RUNNING',
        TimeoutSeconds: config.compute.runTaskTimeoutSeconds,
        Parameters: {
          LaunchType: 'FARGATE',
          Cluster: this.cluster.clusterArn,
          TaskDefinition: this.jobs.sumo.taskDefinition.taskDefinitionArn,
          NetworkConfiguration: networkConfiguration,
          PropagateTags: 'TASK_DEFINITION',
          Overrides: {
            ContainerOverrides: [
              {
                Name: containerName,
                Environment: [
                  { Name: 'RUN_ID', 'Value.$': '$.runId' },
                  { Name: 'CORRELATION_ID', 'Value.$': '$.correlationId' },
                  { Name: 'RUN_INPUT_MANIFEST_KEY', 'Value.$': '$.runInputManifestKey' },
                  { Name: 'OUTPUT_PREFIX', 'Value.$': '$.outputPrefix' },
                  // ECS requires a string; the validator emits maxRuntimeSeconds as a number.
                  {
                    Name: 'MAX_RUNTIME_SECONDS',
                    'Value.$': "States.Format('{}', $.maxRuntimeSeconds)",
                  },
                ],
              },
            ],
          },
          Tags: [
            { Key: 'simtj:runId', 'Value.$': '$.runId' },
            { Key: 'simtj:correlationId', 'Value.$': '$.correlationId' },
          ],
        },
        // SR-01: the finalizer reads these keys (`readTaskStop`).
        ResultSelector: {
          'exitCode.$': '$.Containers[0].ExitCode',
          'startedAt.$': '$.StartedAt',
          'stoppedAt.$': '$.StoppedAt',
          'stoppedReason.$': '$.StoppedReason',
          'taskArn.$': '$.TaskArn',
          'cpu.$': '$.Cpu',
          'memory.$': '$.Memory',
        },
        ResultPath: '$.task',
        // 6.2: only a failed RunTask call is retried. Once a task exists,
        // States.TaskFailed and States.Timeout have no retrier.
        Retry: [
          {
            ErrorEquals: ['ECS.AmazonECSException'],
            IntervalSeconds: 5,
            MaxAttempts: 2,
            BackoffRate: 2,
          },
        ],
        Next: 'RunFinalizer',
        Catch: [
          // A task that stopped non-zero (or before RUNNING) still goes through
          // the finalizer, which maps it to a failure category.
          { ErrorEquals: ['States.TaskFailed'], ResultPath: '$.taskFailure', Next: 'RunFinalizer' },
          // Includes States.Timeout: the failure handler stops the task (SR-03).
          ...toFailureHandler,
        ],
      },
      RunFinalizer: {
        Type: 'Task',
        Resource: 'arn:aws:states:::lambda:invoke',
        // The only state allowed to write SUCCEEDED (11.4).
        Comment: 'simtj:writes=FINALIZING,SUCCEEDED,FAILED',
        Parameters: {
          FunctionName: this.functionsById['run-finalizer'].fn.functionArn,
          'Payload.$': '$',
        },
        // Above the Lambda timeout so a slow finalizer surfaces as
        // Sandbox.Timedout, not States.Timeout.
        TimeoutSeconds: RUN_FINALIZER_STATE_TIMEOUT_SECONDS,
        ResultSelector: { 'status.$': '$.Payload.finalization.status' },
        ResultPath: '$.finalize',
        Retry: lambdaRetry,
        Next: 'Done',
        Catch: toFailureHandler,
      },
      Done: { Type: 'Succeed', Comment: 'simtj:writes=' },
      FailureHandler: {
        Type: 'Task',
        Resource: 'arn:aws:states:::lambda:invoke',
        Comment: 'simtj:writes=FAILED,CANCELLED',
        Parameters: {
          FunctionName: this.functionsById['run-failure-handler'].fn.functionArn,
          'Payload.$': '$',
        },
        TimeoutSeconds: RUN_FAILURE_HANDLER_STATE_TIMEOUT_SECONDS,
        Retry: lambdaRetry,
        Next: 'Failed',
      },
      Failed: { Type: 'Fail', Comment: 'simtj:writes=' },
    };
  }

  /**
   * A job machine `States` map (design "two job machines"): `<Task>` (an
   * `ecs:runTask.sync` step driving the given job) → `Done`, with
   * `Catch States.ALL` → `<FailureStep>` (the given failure Lambda) → `Failed`.
   * Neither machine writes `SUCCEEDED`, so there is no validation gate; every
   * state still carries a `simtj:writes=` Comment. The container environment is
   * the job's `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID` and `INPUT_KEY` from
   * `$.…`, and the task `TimeoutSeconds` is the caller's limit (5.7).
   */
  private buildJobStates(
    job: Extract<JobId, 'network-prep' | 'demand-build'>,
    failureFunction: SimulationFunctionId,
    taskTimeoutSeconds: number,
    networkConfiguration: Record<string, unknown>,
    successTrigger?: SimulationFunctionId,
  ): Record<string, unknown> {
    const fargate = job === 'network-prep' ? this.jobs.networkPrep : this.jobs.demandBuild;
    const taskState = job === 'network-prep' ? 'PrepTask' : 'BuildTask';
    return {
      [taskState]: {
        Type: 'Task',
        Resource: 'arn:aws:states:::ecs:runTask.sync',
        Comment: 'simtj:writes=PREPARING',
        TimeoutSeconds: taskTimeoutSeconds,
        Parameters: {
          LaunchType: 'FARGATE',
          Cluster: this.cluster.clusterArn,
          TaskDefinition: fargate.taskDefinition.taskDefinitionArn,
          NetworkConfiguration: networkConfiguration,
          PropagateTags: 'TASK_DEFINITION',
          Overrides: {
            ContainerOverrides: [
              {
                Name: fargate.container.containerName,
                Environment: [
                  { Name: 'PROJECT_ID', 'Value.$': '$.projectId' },
                  { Name: 'CORRELATION_ID', 'Value.$': '$.correlationId' },
                  { Name: 'JOB_ID', 'Value.$': '$.jobId' },
                  { Name: 'INPUT_KEY', 'Value.$': '$.inputKey' },
                ],
              },
            ],
          },
        },
        ResultPath: '$.task',
        Next: successTrigger === undefined ? 'Done' : 'DefaultDemandTrigger',
        Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: '$.error', Next: 'JobFailed' }],
      },
      ...(successTrigger === undefined
        ? {}
        : {
            // D-15 (30.1, 30.11): after the preparation task ends, start the default demand. It
            // runs after, and outside, the Network_Preparer's READY write, so any failure here
            // (including exhausted retries) ends the execution in Succeed and the area stays READY.
            // The handler never throws; the Retry covers Lambda service errors only.
            DefaultDemandTrigger: {
              Type: 'Task',
              Resource: 'arn:aws:states:::lambda:invoke',
              Comment: 'simtj:writes=',
              Parameters: {
                FunctionName: this.functionsById[successTrigger].fn.functionArn,
                Payload: {
                  'projectId.$': '$.projectId',
                  'jobId.$': '$.jobId',
                  'correlationId.$': '$.correlationId',
                },
              },
              ResultPath: null,
              Retry: [
                {
                  ErrorEquals: [
                    'Lambda.ServiceException',
                    'Lambda.AWSLambdaException',
                    'Lambda.SdkClientException',
                    'Lambda.TooManyRequestsException',
                  ],
                  IntervalSeconds: 2,
                  MaxAttempts: 3,
                  BackoffRate: 2,
                },
              ],
              Catch: [{ ErrorEquals: ['States.ALL'], ResultPath: null, Next: 'Done' }],
              Next: 'Done',
            },
          }),
      Done: { Type: 'Succeed', Comment: 'simtj:writes=' },
      JobFailed: {
        Type: 'Task',
        Resource: 'arn:aws:states:::lambda:invoke',
        Comment: 'simtj:writes=FAILED',
        Parameters: {
          FunctionName: this.functionsById[failureFunction].fn.functionArn,
          // The failure handler (`parseCatchPayload`) requires `jobId` (the area
          // or demand-build id) to find the item; without it every failure was
          // dropped as INVALID_PAYLOAD and the item stayed PENDING forever.
          Payload: {
            'correlationId.$': '$.correlationId',
            'projectId.$': '$.projectId',
            'jobId.$': '$.jobId',
            'inputKey.$': '$.inputKey',
            'error.$': '$.error',
          },
        },
        Next: 'Failed',
      },
      Failed: { Type: 'Fail', Comment: 'simtj:writes=' },
    };
  }

  /**
   * The build-output directory for one service's component: `services/<service>/
   * dist/<componentId>` relative to the repo root (19.4). `ComponentFunction`
   * falls back to a placeholder when the directory is missing, so a
   * credential-free synth works before the services are built (A-12).
   */
  private serviceDist(service: 'simulation' | 'api', id: ComponentId): string {
    // `bin/app.ts` runs from the `infrastructure/cdk` directory; the services
    // live three levels up at the repo root under `services/`.
    return `${this.repoRoot()}/services/${service}/dist/${id}`;
  }

  /** The repo root relative to `infrastructure/cdk` (where synth runs). */
  private repoRoot(): string {
    return '../..';
  }

  /**
   * The environment for one lifecycle function: resource NAMES, ARNs and
   * parameter paths only, never a secret (10.5). The names are the ones
   * `services/simulation/src/runtime.ts` and the API job-failure adapters read
   * (SR-08): the run functions build one shared dependency set, so each gets the
   * full set; the two prep-failure handlers only need the tables and the index.
   *
   * `RUN_STATE_MACHINE_ARN` is built from the machine's physical NAME, not from
   * `this.runStateMachine`: the machine's definition names these functions, so a
   * token reference would make a CloudFormation cycle. The name is the same one
   * the machine and the `states:StartExecution` grant resolve against.
   */
  private functionEnvironment(
    id: SimulationFunctionId,
    config: InfraConfig,
    props: SimulationStackProps,
  ): Record<string, string> {
    const base: Record<string, string> = {
      SIMULATIONS_TABLE: props.simulationsTable.tableName,
      PROJECTS_TABLE: props.projectsTable.tableName,
    };
    if ((PREP_FAILURE_FUNCTION_IDS as readonly string[]).includes(id)) {
      base['PROJECT_ITEMS_INDEX_NAME'] = PROJECT_ITEMS_INDEX_NAME;
      return base;
    }
    if (id === DEFAULT_DEMAND_TRIGGER_ID) {
      base['PROJECT_ITEMS_INDEX_NAME'] = PROJECT_ITEMS_INDEX_NAME;
      base['ARTIFACT_BUCKET'] = props.artifactBucket.bucketName;
      // By name, not by token: the NetworkPrep machine names this function, and a token to
      // the DemandBuild machine would close a cycle through the shared failure functions.
      base['DEMAND_BUILD_STATE_MACHINE_ARN'] = Stack.of(this).formatArn({
        service: 'states',
        resource: 'stateMachine',
        resourceName: stateMachineName(config, 'demandBuild'),
        arnFormat: ArnFormat.COLON_RESOURCE_NAME,
      });
      return base;
    }
    base['ARTIFACTS_BUCKET'] = props.artifactBucket.bucketName;
    base['ENVIRONMENT'] = config.env;
    base['LIMITS_PREFIX'] = this.limitsPrefix();
    base['RUN_STATE_MACHINE_ARN'] = Stack.of(this).formatArn({
      service: 'states',
      resource: 'stateMachine',
      resourceName: stateMachineName(config, 'run'),
      arnFormat: ArnFormat.COLON_RESOURCE_NAME,
    });
    base['IOT_DATA_ENDPOINT'] = props.iotDataEndpoint;
    // The Fallback_Flag parameter exists in `demo` only (Cost_Stack, 7.1).
    if (config.env === 'demo') {
      base['FALLBACK_FLAG_NAME'] = `/simtj/${config.env}/flags/fallbackMode`;
    }
    // `run-cancel` and `run-failure-handler` stop tasks in the sim cluster; their
    // `ecs:StopTask` grants are on this cluster.
    if (id === 'run-cancel' || id === 'run-failure-handler') {
      base['ECS_CLUSTER'] = this.clusterName;
    }
    return base;
  }

  /** `/simtj/<env>/limits`, the Limits_Parameter path prefix (no trailing slash). */
  private limitsPrefix(): string {
    return `/simtj/${this.config.env}/limits`;
  }

  /**
   * Build the Environment-scoped `ArnContext` every function and job role in
   * this stack renders against. Unlike the Agents_Stack (which forbids most
   * accessors), the Simulation_Stack owns real resources for the cluster, the
   * task-definition families and the lifecycle functions, so these accessors
   * return the actual physical names — and the same names 14.2 reuses for the
   * state-machine roles. `functionName` is derived the same way
   * `ComponentFunction` builds its physical name (`SimTJ-<Env>-<id>`), so a
   * machine's `lambda:InvokeFunction` ARN matches the function created here.
   */
  private buildArnContext(config: InfraConfig, props: SimulationStackProps): ArnContext {
    const stack = Stack.of(this);
    const names: ArnResourceNames = {
      artifactBucket: props.artifactBucket.bucketName,
      projectsTable: props.projectsTable.tableName,
      simulationsTable: props.simulationsTable.tableName,
      // No simulation function references the user pool; a sentinel keeps the
      // field present without naming a foreign resource.
      userPoolId: 'SIMULATION_NO_USER_POOL',
      functionName: (id: ComponentId): string => `${config.envPrefix}${id}`,
      roleName: (id: RoleRef): string => `${config.envPrefix}${id}-role`,
      stateMachineName: (machine): string => stateMachineName(config, machine),
      // No simulation function references an AgentCore runtime.
      agentRuntimeId: (agent): string => `${config.lowerPrefix}${agent}`,
      ecrRepoName: (repo: RepoId): string =>
        repo === 'sumo'
          ? `${config.lowerPrefix}${SUMO_REPO_SUFFIX}`
          : `${config.lowerPrefix}${repo}`,
      taskDefinitionFamily: (job: JobId): string => `${config.lowerPrefix}${job}`,
      simClusterName: this.clusterName,
      // Overridden per function by `ComponentFunction`; the job roles do not
      // read it. A sentinel keeps the field present for the job-role rendering.
      ownLogGroupArn: 'SIMULATION_OWN_LOG_GROUP_UNUSED',
      bedrockModelArns: config.bedrock.modelArns,
      helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
      helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    };
    return {
      partition: stack.partition,
      region: stack.region,
      account: stack.account,
      env: config.env,
      names,
    };
  }
}

/**
 * The physical state-machine name per machine key, mirroring the design
 * (`SimTJ-<Env>-Run` / `-NetworkPrep` / `-DemandBuild`). Exported-shape helper
 * so this file and 14.2 agree on the names; 14.2 creates the machines with
 * exactly these names and the state-machine roles' ARNs resolve.
 */
function stateMachineName(
  config: InfraConfig,
  machine: 'run' | 'networkPrep' | 'demandBuild',
): string {
  const suffix =
    machine === 'run' ? 'Run' : machine === 'networkPrep' ? 'NetworkPrep' : 'DemandBuild';
  return `${config.envPrefix}${suffix}`;
}

/** `sumo` → `SumoJob`, `network-prep` → `NetworkPrepJob`, … (construct id). */
function jobConstructId(job: JobId): string {
  return `${pascal(job)}Job`;
}

/** `run-create` → `RunCreateFunction` (construct id). */
function functionConstructId(id: ComponentId): string {
  return `${pascal(id)}Function`;
}

/** Turn a kebab-case id into PascalCase for a construct id. */
function pascal(id: string): string {
  return id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}
