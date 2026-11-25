// `lib/stacks/realtime-stack.ts` — the Realtime_Stack (`SimTJ-<Env>-Realtime`).
//
// The AWS IoT Core authenticated-MQTT-over-WSS plane of one Environment
// (Requirement 12; design "Realtime_Stack", IS-5; tech.md "per-user/project/run
// IoT topic authorization"). The browser subscribes to run status and bounded
// telemetry on the topic structure `simtj/<env>/projects/<projectId>/runs/<runId>`;
// nothing here is a database or a bulk transport (full trajectories go to S3).
//
// What the stack creates, per the design and task 15.1:
//
//  - The `iot-authorizer` `ComponentFunction` (`nodejs24.x`, `arm64`, 5 s): the
//    IoT custom authorizer that AWS IoT invokes on every WSS MQTT connection. It
//    validates the caller's Cognito JWT against `auth.acceptedClientIds` / the
//    user pool and returns a per-connection IoT policy that authorizes exactly
//    the caller's own per-user/project/run topics — so the policy is computed at
//    connect time, never a static broker-wide grant (12.1, 12.2, 12.4). Its only
//    data grant is `dynamodb:GetItem` on both tables (to authorize topic access
//    against project membership and run ownership), rendered from `PERMISSIONS`
//    for the `iot-authorizer` component; the construct adds its own log-group
//    write and nothing else. Its environment carries the user pool ID, the
//    accepted client IDs, the two table names and the topic prefix
//    `simtj/<env>/` — names only, never a secret (10.5; 12.5, 14.42).
//
//  - `AWS::IoT::Authorizer` `simtj-<env>-authorizer` (hyphenated: IoT authorizer
//    names allow `-`, and 8.5 permits underscores only for AgentCore runtimes —
//    Cross-spec gap G-16), backed by the authorizer function, with
//    `SigningDisabled: true` (the WSS client presents a bearer token, not a
//    signed request — realtime-mqtt A-08), `EnableCachingForHttp: false` and
//    status `ACTIVE`. IoT is granted `lambda:InvokeFunction` on the authorizer
//    function with `SourceArn` = the authorizer ARN, so only this authorizer can
//    invoke it (12.1).
//
//  - The `IotEndpoint` custom resource (task 7.6), exposed as
//    `iotEndpointAddress` — the account's `iot:Data-ATS` endpoint the Web_Stack
//    feeds into the Runtime_Config `iotEndpoint` field (IS-8, A-39).
//
//  - IoT logging, in the owner Environment only (IS-5, 12.6). IoT Core logging is
//    an account singleton, so exactly the one Environment named by
//    `cfg.iotLoggingOwner` creates `AWS::IoT::Logging` at `ERROR`, the IAM role
//    IoT assumes to write logs, and the `AWSIotLogsV2` CloudWatch log group with
//    this Environment's retention. The other Environment (and the `none` setting)
//    creates none of the three.
//
//  - NO browser IoT policy. There is no `AWS::IoT::Policy` resource: the custom
//    authorizer returns the per-connection policy, so no static policy ever
//    grants `iot:Publish` / `iot:Subscribe` / `iot:Receive` on `*` (12.2, 12.4).
//    The SUMO task's publish grant on `topic/simtj/<env>/projects/*/runs/*` lives
//    on the Simulation_Stack's task role (PERMISSIONS, IR-012), not here.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Realtime` via the `p()` helper in `bin/app.ts`,
// typed props only, no `fromLookup`, no `tryGetContext`. Every IAM statement on
// the authorizer role comes from `PERMISSIONS` through `toPolicyStatements`; the
// IoT logging role's single statement is the account-logging write IoT Core
// requires, scoped to the `AWSIotLogsV2` log group of this Environment.

import * as path from 'node:path';

import { RemovalPolicy, Stack } from 'aws-cdk-lib';
import { CfnAuthorizer, CfnLogging } from 'aws-cdk-lib/aws-iot';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { IUserPool } from 'aws-cdk-lib/aws-cognito';
import type { ITableV2 } from 'aws-cdk-lib/aws-dynamodb';
import type { Construct } from 'constructs';

import type { ComponentId } from '../limits.js';
import type { InfraConfig } from '../config.js';
import { checkPhysicalName } from '../naming.js';
import { repoRoot } from '../repo-root.js';
import {
  type ArnContext,
  type ArnResourceNames,
  PERMISSIONS,
  type RepoId,
  type RoleRef,
} from '../permissions.js';
import { NagSuppressions } from 'cdk-nag';

import { ComponentFunction } from '../constructs/component-function.js';
import { IotEndpoint } from '../constructs/iot-endpoint.js';
import { IOT_LOGGING_ROLE_SUPPRESSION } from '../nag-suppressions.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** The IoT custom authorizer timeout: exactly 5 seconds (task 15.1). */
const AUTHORIZER_TIMEOUT_SECONDS = 5 as const;

/** The authorizer handler entrypoint in the `services/realtime` build output. */
const AUTHORIZER_HANDLER = 'index.handler' as const;

/**
 * The `services/realtime` build output for the IoT authorizer handler (19.4,
 * design "Function inventory"). The handler is owned by `realtime-agent` in
 * `services/realtime`; this stack references only the build-output directory and
 * copies no handler source into `infrastructure/cdk`. When the directory is
 * absent, `ComponentFunction` falls back to an inline placeholder so a
 * credential-free synth stays clean (A-12). The path is resolved from this
 * module up to the repo root so it is stable regardless of the synth working
 * directory.
 */
const AUTHORIZER_CODE_DIR = path.join(
  repoRoot(import.meta.url),
  'services/realtime/dist/iot-authorizer',
);

/**
 * The CloudWatch log group AWS IoT Core writes account-level logs to. The name
 * is fixed by the IoT service (`AWSIotLogsV2`), not chosen by us, so it is not
 * subject to the `SimTJ-<Env>-` prefix rule; it exists only in the one
 * Environment that owns IoT logging (IS-5, 12.6).
 */
const IOT_LOGS_GROUP_NAME = 'AWSIotLogsV2' as const;

/** The default log level for account-level IoT logging: `ERROR` (12.6). */
const IOT_LOG_LEVEL_ERROR = 'ERROR' as const;

/** The IoT custom-authorizer status: `ACTIVE` so it can authorize connections. */
const AUTHORIZER_STATUS_ACTIVE = 'ACTIVE' as const;

/** Props for the Realtime_Stack. */
export interface RealtimeStackProps extends SimtjStackProps {
  /**
   * The Cognito user pool the custom authorizer validates the connection JWT
   * against (12.1). Passed as a typed construct reference from the Auth_Stack;
   * only its `userPoolId` reaches the authorizer environment.
   */
  readonly userPool: IUserPool;
  /**
   * The app client IDs the custom authorizer accepts as the JWT audience: the
   * Public_Client in every Environment, plus the E2E_Client in `dev` only
   * (14.42). Passed from `auth.acceptedClientIds`.
   */
  readonly acceptedClientIds: readonly string[];
  /**
   * The Projects_Table the authorizer reads to authorize topic access against
   * project membership (`dynamodb:GetItem`, PERMISSIONS IR-013). Passed as a
   * typed reference from the Metadata_Stack; its name reaches the authorizer
   * environment and its ARN scopes the role's `GetItem` grant.
   */
  readonly projectsTable: ITableV2;
  /**
   * The Simulations_Table the authorizer reads to authorize per-run topic access
   * (`dynamodb:GetItem`, PERMISSIONS IR-013). Passed from the Metadata_Stack.
   */
  readonly simulationsTable: ITableV2;
}

/**
 * The AWS IoT Core authenticated-MQTT-over-WSS plane of one Environment
 * (Requirement 12). Exposes the typed references the Web_Stack and Api_Stack
 * need: the IoT custom-authorizer name and the ATS endpoint address.
 */
export class RealtimeStack extends SimtjStack {
  /** The IoT custom authorizer `ComponentFunction` (`iot-authorizer`, 5 s). */
  readonly authorizerFunction: ComponentFunction;

  /** The `AWS::IoT::Authorizer` custom authorizer. */
  readonly authorizer: CfnAuthorizer;

  /**
   * The custom authorizer name `simtj-<env>-authorizer` (hyphenated, G-16). The
   * Web_Stack passes this to the browser as the `x-amz-customauthorizer-name`
   * WSS query parameter; the Api_Stack surfaces it in the Runtime_Config.
   */
  readonly authorizerName: string;

  /**
   * The account's `iot:Data-ATS` endpoint address (a deploy-time token). The
   * Web_Stack feeds this into the Runtime_Config `iotEndpoint` field (IS-8, A-39).
   */
  readonly iotEndpointAddress: string;

  /**
   * Every `ComponentFunction` this stack owns, for the Observability_Stack's
   * `functions` prop (design `bin/app.ts` wiring: `...realtime.functions`). Only
   * the IoT authorizer today.
   */
  readonly functions: readonly ComponentFunction[];

  constructor(scope: Construct, name: string, props: RealtimeStackProps) {
    // `bin/app.ts` passes `p('Realtime')` = `SimTJ-<Env>-Realtime`; `SimtjStack`
    // sets it as the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;
    const { env } = config;

    // 1. IoT custom authorizer function --------------------------------------
    //
    // The `iot-authorizer` `ComponentFunction`: its only data grant is
    // `dynamodb:GetItem` on both tables (PERMISSIONS, IR-013), used to authorize
    // topic access against project membership and run ownership; the construct
    // adds its own log-group write and nothing else. The environment carries the
    // names the handler needs to validate the JWT and build the per-connection
    // policy — the user pool ID, the accepted client IDs, the two table names and
    // the topic prefix `simtj/<env>/` — never a secret (10.5; 12.5, 14.42).
    const arnContext = this.buildArnContext(config, props);
    this.authorizerFunction = new ComponentFunction(this, 'IotAuthorizerFunction', {
      config,
      arnContext,
      componentId: 'iot-authorizer',
      codeDir: AUTHORIZER_CODE_DIR,
      handler: AUTHORIZER_HANDLER,
      runtime: 'nodejs24.x',
      timeoutSeconds: AUTHORIZER_TIMEOUT_SECONDS,
      environment: {
        USER_POOL_ID: props.userPool.userPoolId,
        ACCEPTED_CLIENT_IDS: props.acceptedClientIds.join(','),
        PROJECTS_TABLE: arnContext.names.projectsTable,
        SIMULATIONS_TABLE: arnContext.names.simulationsTable,
        TOPIC_PREFIX: `simtj/${env}/`,
      },
    });
    this.functions = [this.authorizerFunction];

    // 2. AWS::IoT::Authorizer ------------------------------------------------
    //
    // `simtj-<env>-authorizer`. `SigningDisabled: true` because the WSS client
    // presents a bearer token, not a SigV4-signed request (realtime-mqtt A-08);
    // `EnableCachingForHttp: false` (the authorizer decision is per MQTT
    // connection, not cached per HTTP token); status `ACTIVE` so it authorizes
    // connections (12.1). The name is hyphenated — IoT authorizer names allow
    // `-`, and 8.5 reserves the underscore form for AgentCore runtimes only
    // (G-16), so this is the lowercase mixed form, not `checkPhysicalName`'s
    // `lowercase` prefix kind which would also pass. We keep the explicit
    // lowercase prefix for consistency with other lowercase resources.
    this.authorizerName = checkPhysicalName('lowercase', `${config.lowerPrefix}authorizer`, env);
    this.authorizer = new CfnAuthorizer(this, 'IotAuthorizer', {
      authorizerName: this.authorizerName,
      authorizerFunctionArn: this.authorizerFunction.fn.functionArn,
      signingDisabled: true,
      enableCachingForHttp: false,
      status: AUTHORIZER_STATUS_ACTIVE,
    });

    // IoT must be able to invoke exactly this authorizer function, and only when
    // acting for this authorizer (`SourceArn` = the authorizer ARN) (12.1).
    this.authorizerFunction.fn.addPermission('AllowIotInvokeAuthorizer', {
      principal: new iam.ServicePrincipal('iot.amazonaws.com'),
      action: 'lambda:InvokeFunction',
      sourceArn: this.authorizer.attrArn,
    });

    // 3. IoT ATS endpoint ----------------------------------------------------
    //
    // The account's `iot:Data-ATS` endpoint address, resolved at deploy by the
    // `IotEndpoint` custom resource (task 7.6) and surfaced for the Web_Stack's
    // Runtime_Config `iotEndpoint` field (IS-8, A-39).
    const endpoint = new IotEndpoint(this, 'IotEndpoint');
    this.iotEndpointAddress = endpoint.endpointAddress;

    // 4. Account-level IoT logging (owner Environment only) ------------------
    //
    // IoT Core logging is an account singleton (12.6), so exactly the one
    // Environment named by `cfg.iotLoggingOwner` creates it. The `demo`/`dev`
    // that is not the owner — and the `none` setting — creates none of the three
    // resources below (IS-5).
    if (config.iotLoggingOwner === env) {
      this.createIotLogging(config);
    }
  }

  /**
   * Create the account-level IoT logging resources for the owner Environment:
   * the `AWSIotLogsV2` CloudWatch log group with this Environment's retention,
   * the IAM role AWS IoT Core assumes to write to it, and the
   * `AWS::IoT::Logging` configuration at `ERROR` (IS-5, 12.6). These are an
   * account singleton; only the owner Environment reaches this method.
   */
  private createIotLogging(config: InfraConfig): void {
    const retain = config.removal.stateful === 'RETAIN';

    // The fixed `AWSIotLogsV2` CloudWatch log group with the Environment
    // retention (30 d dev / 90 d demo, 5.12). The name is dictated by the IoT
    // service, so it carries no `SimTJ-<Env>-` prefix.
    const logGroup = new logs.LogGroup(this, 'IotLogGroup', {
      logGroupName: IOT_LOGS_GROUP_NAME,
      retention:
        config.observability.retentionDays === 90
          ? logs.RetentionDays.THREE_MONTHS
          : logs.RetentionDays.ONE_MONTH,
      removalPolicy: retain ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // The role AWS IoT Core assumes to write account logs. Its only statement is
    // the CloudWatch write on exactly the `AWSIotLogsV2` group's streams —
    // `logs:CreateLogStream`, `logs:PutLogEvents` — plus the `logs:CreateLogGroup`
    // the service needs to (re)create the group if absent, all scoped to this one
    // group. No `*` resource, so no `iam-exceptions` entry is needed (12.6).
    const loggingRole = new iam.Role(this, 'IotLoggingRole', {
      roleName: checkPhysicalName('mixedCase', `${config.envPrefix}iot-logging-role`, config.env),
      assumedBy: new iam.ServicePrincipal('iot.amazonaws.com'),
    });
    loggingRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
        resources: [logGroup.logGroupArn, `${logGroup.logGroupArn}:*`],
      }),
    );

    // The role's single statement scopes `logs:*` writes to exactly the
    // `AWSIotLogsV2` group's streams (`<group>:*`), which cdk-nag's IAM5 flags as
    // a wildcard. This is the account-logging write IoT Core requires, scoped to
    // one group; suppressed here on the role construct (not the path registry)
    // because the role exists only in this owner Environment (IS-5). The reason
    // lives in `nag-suppressions.ts` so every suppression is reviewable there.
    NagSuppressions.addResourceSuppressions(
      loggingRole,
      [{ id: IOT_LOGGING_ROLE_SUPPRESSION.id, reason: IOT_LOGGING_ROLE_SUPPRESSION.reason }],
      true,
    );

    // The account-level logging configuration at `ERROR` (12.6). `accountId` is
    // the stack account token; the role must exist first so IoT can assume it.
    const logging = new CfnLogging(this, 'IotLogging', {
      accountId: Stack.of(this).account,
      defaultLogLevel: IOT_LOG_LEVEL_ERROR,
      roleArn: loggingRole.roleArn,
    });
    logging.node.addDependency(loggingRole);
    logging.node.addDependency(logGroup);
  }

  /**
   * Build the Environment-scoped `ArnContext` the `iot-authorizer` role renders
   * against. Only the fields the authorizer entry references are meaningful —
   * the two table names (its `dynamodb:GetItem` grant) and `ownLogGroupArn`
   * (overridden per function by `ComponentFunction`). Every other resource-name
   * *function* field throws if ever called, so a future table change that routed
   * an un-owned resource to the authorizer role would be a synth error rather
   * than a silently rendered ARN; the unreferenced scalar fields carry an inert
   * sentinel string.
   */
  private buildArnContext(config: InfraConfig, props: RealtimeStackProps): ArnContext {
    const stack = Stack.of(this);
    const NONE = 'REALTIME_UNUSED' as const;
    const names: ArnResourceNames = {
      projectsTable: props.projectsTable.tableName,
      simulationsTable: props.simulationsTable.tableName,
      // Scalar fields the authorizer entry never references: inert sentinels.
      artifactBucket: NONE,
      userPoolId: NONE,
      simClusterName: NONE,
      // Overridden per function by `ComponentFunction`; a sentinel keeps the
      // field present for the (unused) direct rendering.
      ownLogGroupArn: NONE,
      bedrockModelArns: config.bedrock.modelArns,
      helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
      helperMemoryArn: 'UNUSED_HELPER_MEMORY',
      // Function fields the authorizer role must never call. Each throws, so an
      // accidental grant beyond `dynamodb:GetItem` on the two tables is a synth
      // error rather than a silently rendered ARN.
      functionName: () => forbidden('functionName'),
      roleName: (id: RoleRef) => forbidden(`roleName(${id})`),
      stateMachineName: () => forbidden('stateMachineName'),
      agentRuntimeId: () => forbidden('agentRuntimeId'),
      ecrRepoName: (repo: RepoId) => forbidden(`ecrRepoName(${repo})`),
      taskDefinitionFamily: () => forbidden('taskDefinitionFamily'),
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
 * Throw for an `ArnResourceNames` accessor the `iot-authorizer` role must never
 * use. Its single entry references only the two tables, so reaching one of these
 * means a forbidden grant slipped into `PERMISSIONS`; failing here turns that
 * into a synth error rather than a silently rendered ARN.
 */
function forbidden(field: string): never {
  throw new Error(
    `Realtime_Stack ArnContext.${field} must never be called: the iot-authorizer role references only the two tables (IR-013)`,
  );
}

/** Narrow the `ComponentId` for the authorizer; it is `iot-authorizer`. */
export const IOT_AUTHORIZER_COMPONENT_ID: ComponentId = 'iot-authorizer';

/**
 * The permission entries the `iot-authorizer` role owns, for a test that wants
 * to assert the role's grants without re-deriving them. The authorizer renders
 * these through `ComponentFunction`; exported so the colocated test can check
 * the role holds exactly `dynamodb:GetItem` on both tables and no S3 action.
 */
export const IOT_AUTHORIZER_ENTRIES = PERMISSIONS.filter(
  (entry) => entry.component === IOT_AUTHORIZER_COMPONENT_ID,
);
