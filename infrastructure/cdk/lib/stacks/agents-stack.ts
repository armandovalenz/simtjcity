// `lib/stacks/agents-stack.ts` — the Agents_Stack (`SimTJ-<Env>-Agents`).
//
// The two product-agent AgentCore runtimes — planning and evaluation — and the
// ECR repositories that hold their container images (design "Agents_Stack",
// IS-16; Requirement 13). Each runtime is a Python Strands agent on Amazon
// Bedrock AgentCore Runtime that reaches SimTJ data only through the SimTJ HTTP
// API with the caller's access token (13.5), so neither runtime role carries a
// single S3 or DynamoDB action — the `AGENT_NO_DATA` lint rule enforces that in
// `loadConfig`, and this stack renders its two roles straight from `PERMISSIONS`
// so it cannot add one.
//
// What the stack creates, per the design (13.1–13.10, IS-16):
//
//  - ECR `simtj-<env>-planning` and `simtj-<env>-evaluation`: immutable tags,
//    scan on push, a lifecycle rule that keeps the 10 most recent images
//    (5.13, 13.1). The repositories stay here (IS-6); their lowercase names keep
//    the `simtj-<env>-` prefix even though the runtime names do not (13.1).
//  - `CfnRuntime` `simtj_<env>_planning` and `simtj_<env>_evaluation` — the only
//    8.5 exception, an underscore prefix with no hyphen, because
//    `CreateAgentRuntime` restricts names to `[a-zA-Z][a-zA-Z0-9_]{0,47}`
//    (checked by `checkPhysicalName('agentCoreRuntime', …)`). Container URI
//    `<repo>@<digest>` (the `UNSET` placeholder tolerated at synth, A-12/IS-6),
//    `NetworkMode: PUBLIC`, no `AuthorizerConfiguration` (IAM SigV4 inbound
//    only, 13.7), `RequestHeaderConfiguration.RequestHeaderAllowlist` exactly
//    the one Access_Token_Header (13.10), environment `BEDROCK_MODEL_ID` (the
//    inference profile id parsed from `bedrockModelArns`) and
//    `API_BASE_URL_PARAMETER` (`/simtj/<env>/<agent>/apiBaseUrl`, IS-16). No
//    table or bucket name is passed.
//  - One execution role per runtime, rendered from `PERMISSIONS` for
//    `planning-runtime` / `evaluation-runtime`: Bedrock invoke on
//    `bedrockModelArns` (same list for both, 13.8), ECR pull on its own
//    repository, `ssm:GetParameter` on its own API-base-URL parameter (IS-16).
//    The own-log-group write is a separate `iam.Policy` scoped to the runtime's
//    log group by name, which avoids a role ↔ runtime dependency cycle (13.4).
//  - An explicit `AWS::Logs::LogGroup`
//    `/aws/bedrock-agentcore/runtimes/<runtimeId>-DEFAULT` per runtime with the
//    Environment retention (5.12). AgentCore creates that group lazily on first
//    log write, so a retention custom resource right after creation would fail.
//
// The Agents_Stack takes no Api_Stack reference: the API base URL travels
// through the SSM parameter the Api_Stack writes, and each role reads only its
// own parameter by a name-built ARN, so no stack cycle appears (IS-16).
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Agents` via the `p()` helper in `bin/app.ts`,
// typed props only, every IAM statement from `PERMISSIONS` through
// `toPolicyStatements`. The ECR repositories are owned by the Images_Stack
// (IS-6) and arrive as the typed `repositories` prop.

import { createHash } from 'node:crypto';

import { ArnFormat, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { CfnGuardrail, CfnGuardrailVersion } from 'aws-cdk-lib/aws-bedrock';
import { CfnMemory, CfnRuntime } from 'aws-cdk-lib/aws-bedrockagentcore';
import type { IRepository } from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

import type { EnvName, InfraConfig } from '../config.js';
import {
  HELPER_BLOCKED_INPUT_MESSAGE,
  HELPER_BLOCKED_OUTPUT_MESSAGE,
  HELPER_CONTENT_POLICY,
  HELPER_SENSITIVE_INFORMATION_POLICY,
} from '../helper-guardrail.js';
import { checkPhysicalName, runtimePrefix } from '../naming.js';
import {
  type ArnContext,
  type ArnResourceNames,
  PERMISSIONS,
  type RepoId,
  type RoleId,
  toPolicyStatements,
} from '../permissions.js';
import { ecrAuthTokenStatement } from '../constructs/ecr-auth-token.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** The two product agents this stack hosts. */
type Agent = 'planning' | 'evaluation';

/**
 * The one custom request header AgentCore forwards to the runtime: the caller's
 * Cognito access token (13.10). Its name begins with the mandatory
 * `X-Amzn-Bedrock-AgentCore-Runtime-Custom-` prefix, so AgentCore passes it only
 * because it is listed in the runtime's allowlist. The allowlist is exactly this
 * one element on both runtimes.
 */
export const ACCESS_TOKEN_HEADER =
  'X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token' as const;

/**
 * The AI Helper memory namespace templates, one per long-term strategy. They must equal
 * `STRATEGY_NAMESPACE_TEMPLATES` in
 * `services/agents/planning/src/simtj_planning_agent/helper/memory.py`: the planning agent
 * writes and reads records under exactly these paths, and the Memory resource only extracts
 * records into them.
 */
export const HELPER_MEMORY_NAMESPACES = {
  summary: '/simtj/helper/actors/{actorId}/summaries/{sessionId}/',
  semantic: '/simtj/helper/actors/{actorId}/semantic/',
  preference: '/simtj/helper/actors/{actorId}/preferences/',
} as const;
/** Days an AI Helper short-term event is kept before AgentCore expires it (allowed range 7 to 365). */
export const HELPER_MEMORY_EVENT_EXPIRY_DAYS = 30;
/** The AgentCore runtime network mode: public egress, no customer VPC (design). */
const NETWORK_MODE_PUBLIC = 'PUBLIC' as const;

/**
 * A typed reference to one AgentCore runtime, exposed for the Api_Stack. The
 * AI_Worker_Functions get `bedrock-agentcore:InvokeAgentRuntime` on these ARNs
 * (and their endpoints) through their own `PERMISSIONS` entries; the Api_Stack
 * reads `arn`/`id` to confirm it targets this Environment's runtimes.
 */
export interface AgentRuntimeRef {
  /** The `CfnRuntime` construct. */
  readonly runtime: CfnRuntime;
  /** The runtime ARN (`attrAgentRuntimeArn`), a deploy-time token. */
  readonly arn: string;
  /** The runtime id (`attrAgentRuntimeId`), a deploy-time token. */
  readonly id: string;
  /** The ECR repository that holds the runtime's container image. */
  readonly repository: IRepository;
  /** The runtime's execution role. */
  readonly executionRole: iam.Role;
}

/** The two runtimes this stack exposes, keyed by agent. */
export interface AgentRuntimes {
  readonly planning: AgentRuntimeRef;
  readonly evaluation: AgentRuntimeRef;
}

/** Props for the Agents_Stack: only the shared frozen config (design). */
export interface AgentsStackProps extends SimtjStackProps {
  /** The two agent image repositories (Images_Stack, IS-6). */
  readonly repositories: Readonly<Record<Agent, IRepository>>;
}

/**
 * The two product-agent AgentCore runtimes and their image repositories
 * (Requirement 13). Exposes `runtimes` (`AgentRuntimes`) as typed construct
 * references for the Api_Stack; it holds no data-store prop and grants no data
 * action — the runtime roles are rendered from `PERMISSIONS` only.
 */
export class AgentsStack extends SimtjStack {
  /** The two AgentCore runtimes, keyed by agent (design "Exposes `runtimes`"). */
  readonly runtimes: AgentRuntimes;
  /** The AI Helper AgentCore Memory. Only the planning runtime role may use it (IR-045). */
  readonly helperMemory: CfnMemory;
  /** The AI Helper guardrail (draft). The runtime uses the pinned `helperGuardrailVersion`. */
  readonly helperGuardrail: CfnGuardrail;
  /** The immutable guardrail version the planning runtime passes on every Helper model call. */
  readonly helperGuardrailVersion: CfnGuardrailVersion;

  constructor(scope: Construct, name: string, props: AgentsStackProps) {
    // `bin/app.ts` passes `p('Agents')` = `SimTJ-<Env>-Agents`; `SimtjStack`
    // sets it as the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;

    this.helperMemory = this.buildHelperMemory(config);
    this.helperGuardrail = this.buildHelperGuardrail(config);
    this.helperGuardrailVersion = this.buildHelperGuardrailVersion(this.helperGuardrail);
    this.runtimes = {
      planning: this.buildAgent(
        'planning',
        'planning-runtime',
        config,
        props.repositories.planning,
      ),
      evaluation: this.buildAgent(
        'evaluation',
        'evaluation-runtime',
        config,
        props.repositories.evaluation,
      ),
    };
  }

  /**
   * The AI Helper AgentCore Memory (IR-045): short-term events that expire, plus the three
   * built-in long-term strategies (summary, semantic, user preference) with the exact
   * namespace templates the planning agent uses. Built-in strategies need no memory
   * execution role and no customer key; the data is encrypted with an AWS-owned key.
   */
  private buildHelperMemory(config: InfraConfig): CfnMemory {
    const name = checkPhysicalName(
      'agentCoreRuntime',
      `${runtimePrefix(config.env)}helper_memory`,
      config.env,
    );
    return new CfnMemory(this, 'HelperMemory', {
      name,
      description: 'AI Helper conversation memory for the planning product agent (IR-045).',
      eventExpiryDuration: HELPER_MEMORY_EVENT_EXPIRY_DAYS,
      memoryStrategies: [
        {
          summaryMemoryStrategy: {
            name: 'helper_summary',
            namespaceTemplates: [HELPER_MEMORY_NAMESPACES.summary],
          },
        },
        {
          semanticMemoryStrategy: {
            name: 'helper_semantic',
            namespaceTemplates: [HELPER_MEMORY_NAMESPACES.semantic],
          },
        },
        {
          userPreferenceMemoryStrategy: {
            name: 'helper_preference',
            namespaceTemplates: [HELPER_MEMORY_NAMESPACES.preference],
          },
        },
      ],
    });
  }
  /**
   * The AI Helper guardrail (IR-045): prompt-attack, content and sensitive-information filters.
   * The policy lives in `lib/helper-guardrail.ts`. No KMS key: the AWS-owned key applies, as for
   * the Memory.
   */
  private buildHelperGuardrail(config: InfraConfig): CfnGuardrail {
    return new CfnGuardrail(this, 'HelperGuardrail', {
      name: checkPhysicalName('mixedCase', `${config.envPrefix}HelperGuardrail`, config.env),
      description: 'AI Helper input and output guardrail for the planning runtime (IR-045).',
      blockedInputMessaging: HELPER_BLOCKED_INPUT_MESSAGE,
      blockedOutputsMessaging: HELPER_BLOCKED_OUTPUT_MESSAGE,
      contentPolicyConfig: HELPER_CONTENT_POLICY,
      sensitiveInformationPolicyConfig: HELPER_SENSITIVE_INFORMATION_POLICY,
    });
  }
  /**
   * A version is an immutable snapshot. The construct id carries a hash of the guardrail
   * properties, so any policy change creates a new version resource (and a new
   * `HELPER_GUARDRAIL_VERSION`); an unchanged policy keeps the same version.
   */
  private buildHelperGuardrailVersion(guardrail: CfnGuardrail): CfnGuardrailVersion {
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          HELPER_BLOCKED_INPUT_MESSAGE,
          HELPER_BLOCKED_OUTPUT_MESSAGE,
          HELPER_CONTENT_POLICY,
          HELPER_SENSITIVE_INFORMATION_POLICY,
        ]),
      )
      .digest('hex')
      .slice(0, 8);
    return new CfnGuardrailVersion(this, `HelperGuardrailVersion${digest}`, {
      guardrailIdentifier: guardrail.attrGuardrailId,
      description: `Pinned AI Helper guardrail, policy hash ${digest} (IR-045).`,
    });
  }
  /** Create the ECR repository, execution role and `CfnRuntime` for one agent. */
  private buildAgent(
    agent: Agent,
    roleId: RoleId,
    config: InfraConfig,
    repository: IRepository,
  ): AgentRuntimeRef {
    const { env } = config;

    // 1. ECR repository ------------------------------------------------------
    //
    // Owned by the Images_Stack (IS-6) and passed in as a typed prop, so the
    // repository and its pushed image exist before this stack is deployed and
    // survive its rollback.

    // 2. Execution role ------------------------------------------------------
    //
    // Assumed by the AgentCore service. Its data statements come ONLY from
    // `PERMISSIONS` for this runtime role, rendered against the Environment ARN
    // context — Bedrock invoke on `bedrockModelArns`, ECR pull on this repo, and
    // `ssm:GetParameter` on this agent's API-base-URL parameter. There is no S3
    // or DynamoDB entry in the table for either runtime (AGENT_NO_DATA), so the
    // role cannot reach SimTJ data (13.1, 13.5).
    const executionRole = new iam.Role(this, `${titleCase(agent)}RuntimeRole`, {
      roleName: checkPhysicalName('mixedCase', `${config.envPrefix}${agent}-runtime-role`, env),
      assumedBy: new iam.ServicePrincipal('bedrock-agentcore.amazonaws.com'),
    });

    const arnContext = this.buildArnContext(config);
    const entries = PERMISSIONS.filter((entry) => entry.component === roleId);
    for (const statement of toPolicyStatements(entries, arnContext)) {
      executionRole.addToPolicy(statement);
    }
    // `ecr:GetAuthorizationToken` has no resource form; AgentCore requires it
    // alongside the repository-scoped pull actions at runtime creation. It goes
    // in the same DefaultPolicy the runtime depends on (below).
    executionRole.addToPolicy(ecrAuthTokenStatement());

    // 3. AgentCore runtime ---------------------------------------------------
    //
    // `simtj_<env>_<agent>` (the 8.5 underscore exception). Container by digest,
    // public network mode, IAM-only inbound (no authorizer), and the single
    // allowlisted custom header that carries the caller's access token (13.10).
    const runtimeName = checkPhysicalName('agentCoreRuntime', `${runtimePrefix(env)}${agent}`, env);
    const runtime = new CfnRuntime(this, `${titleCase(agent)}Runtime`, {
      agentRuntimeName: runtimeName,
      agentRuntimeArtifact: {
        containerConfiguration: {
          // `<repo>@<digest>`. The digest is `UNSET` until the image is built
          // and pushed; a credential-free synth tolerates the placeholder URI
          // and the first deploy supplies the real digest (A-12, IS-6).
          containerUri: `${repository.repositoryUri}@${config.images[agent]}`,
        },
      },
      roleArn: executionRole.roleArn,
      // Public egress, no customer VPC attachment (design).
      networkConfiguration: { networkMode: NETWORK_MODE_PUBLIC },
      // IAM SigV4 inbound only — no `authorizerConfiguration` at all (13.7).
      // Exactly the one access-token header is forwarded to the runtime (13.10).
      requestHeaderConfiguration: { requestHeaderAllowlist: [ACCESS_TOKEN_HEADER] },
      // Names, ARNs and parameter paths only — never a table or bucket name,
      // never a secret (10.5-style discipline; 13.1, IS-16).
      environmentVariables: {
        BEDROCK_MODEL_ID: config.bedrock.inferenceProfileId,
        ...(agent === 'planning' ? this.helperEnvironment(config) : {}),
        API_BASE_URL_PARAMETER: this.apiBaseUrlParameterName(agent, env),
        // Read by the planning runtime (`SIMTJ_ENV_NAME`) and both runtimes' SigV4
        // signing (`AWS_REGION`).
        SIMTJ_ENV_NAME: env,
        AWS_REGION: config.region,
      },
    });

    // AgentCore validates the ECR pull grants (and the rest of the role's
    // statements) when the runtime is created. `addToPolicy` puts them in the
    // role's `DefaultPolicy`, a separate resource; without this dependency
    // CloudFormation creates the runtime first and the create fails with
    // "Access denied while validating ECR URI". The log-group policy below
    // cannot be a dependency: it references the runtime's id.
    const defaultPolicy = executionRole.node.tryFindChild('DefaultPolicy');
    if (defaultPolicy === undefined) {
      throw new Error(`${agent} runtime role has no DefaultPolicy to depend on`);
    }
    runtime.node.addDependency(defaultPolicy);

    // 4. Runtime log group ---------------------------------------------------
    //
    // AgentCore only creates `/aws/bedrock-agentcore/runtimes/<runtimeId>-DEFAULT`
    // on the runtime's first log write, so the group is declared explicitly with
    // the Environment retention (30 d dev / 90 d demo); AgentCore then writes
    // into it.
    this.createRuntimeLogGroup(agent, runtime, config);

    // The role's own-log-group write is a SEPARATE `iam.Policy` scoped to that
    // log group by name (13.4). Keeping it off the role's inline policy and
    // referencing the group by a name-built ARN (not the runtime construct)
    // means the role does not depend on the runtime, so there is no
    // role ↔ runtime creation cycle.
    const logGroupArn = this.runtimeLogGroupArn(runtime);
    new iam.Policy(this, `${titleCase(agent)}RuntimeLogPolicy`, {
      roles: [executionRole],
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
          resources: [`${logGroupArn}:*`],
        }),
      ],
    });

    return {
      runtime,
      arn: runtime.attrAgentRuntimeArn,
      id: runtime.attrAgentRuntimeId,
      repository,
      executionRole,
    };
  }

  /**
   * Build the Environment-scoped `ArnContext` the runtime roles render against.
   * Only the fields the two runtime entries reference are meaningful
   * (`bedrockModelArns`, `ecrRepoName`, and the SSM `apiBaseUrlParameter` path,
   * which the renderer derives from `env`); every resource-name *function* field
   * throws if ever called, so a future table change that routed an un-owned
   * resource to a runtime role would be a synth error rather than a silently
   * rendered ARN. The scalar name fields (bucket, tables, user pool, cluster,
   * own-log-group) are never referenced by a runtime entry, so they carry an
   * inert sentinel string rather than a real name.
   */
  private buildArnContext(config: InfraConfig): ArnContext {
    const stack = Stack.of(this);
    // Sentinel for the scalar name fields no runtime entry references. It is
    // never rendered into a statement; if one ever appeared in a template it
    // would be obvious it came from a forbidden reference.
    const NONE = 'AGENT_NO_DATA_UNUSED' as const;
    const names: ArnResourceNames = {
      // ECR repositories: the one kind of resource (besides the SSM parameter
      // and the Bedrock model list) a runtime role is permitted to reference.
      ecrRepoName: (repo: RepoId): string => `${config.lowerPrefix}${repo}`,
      bedrockModelArns: config.bedrock.modelArns,
      // The AI Helper grants (IR-045): only the planning entries reference them.
      helperBedrockModelArns: config.bedrock.helperModelArns ?? [],
      helperMemoryArn: this.helperMemory.attrMemoryArn,
      helperGuardrailArn: this.helperGuardrail.attrGuardrailArn,
      // `<guardrail ARN>:<version>`, the value the `bedrock:GuardrailIdentifier` condition matches.
      helperGuardrailVersionArn: `${this.helperGuardrail.attrGuardrailArn}:${this.helperGuardrailVersion.attrVersion}`,
      // Scalar fields a runtime role never references: inert sentinel values.
      artifactBucket: NONE,
      projectsTable: NONE,
      simulationsTable: NONE,
      userPoolId: NONE,
      simClusterName: NONE,
      ownLogGroupArn: NONE,
      // Function fields a runtime role must never call. Each throws, so an
      // accidental data grant is a synth error (defence in depth behind
      // AGENT_NO_DATA / the no-data-store-prop rule). Typed per field so no
      // resource name is ever silently rendered.
      functionName: () => forbidden('functionName'),
      roleName: () => forbidden('roleName'),
      stateMachineName: () => forbidden('stateMachineName'),
      agentRuntimeId: () => forbidden('agentRuntimeId'),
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

  /**
   * The AI Helper variables of the planning runtime: the Memory id (a deploy-time token) and
   * the model id parsed from `helperBedrockModelArns`. `AWS_REGION` is already set for both
   * runtimes. Synth fails without the helper model ARNs, so a deploy never ships a runtime
   * that holds the Memory grant but no model grant.
   */
  private helperEnvironment(config: InfraConfig): Record<string, string> {
    const modelId = config.bedrock.helperInferenceProfileId;
    if (modelId === undefined || config.bedrock.helperModelArns === undefined) {
      throw new Error(
        `Agents_Stack requires the CDK context key helperBedrockModelArns for ${config.env} (IR-045)`,
      );
    }
    return {
      HELPER_MEMORY_ID: this.helperMemory.attrMemoryId,
      HELPER_MODEL_ID: modelId,
      HELPER_GUARDRAIL_ID: this.helperGuardrail.attrGuardrailId,
      HELPER_GUARDRAIL_VERSION: this.helperGuardrailVersion.attrVersion,
      SPIN_DELEGATION_ENABLED: String(config.spinDelegationEnabled),
    };
  }
  /** `/simtj/<env>/<agent>/apiBaseUrl` — the parameter the Api_Stack writes (IS-16). */
  private apiBaseUrlParameterName(agent: Agent, env: EnvName): string {
    return `/simtj/${env}/${agent}/apiBaseUrl`;
  }

  /**
   * The ARN of the AgentCore-created runtime log group. AgentCore names it
   * `/aws/bedrock-agentcore/runtimes/<runtimeId>-DEFAULT`; `<runtimeId>` is only
   * known at deploy (`attrAgentRuntimeId`), so the ARN carries a token.
   */
  private runtimeLogGroupArn(runtime: CfnRuntime): string {
    const stack = Stack.of(this);
    // CloudWatch Logs ARNs separate the log-group name with a colon
    // (`log-group:<name>`), so the COLON_RESOURCE_NAME format applies.
    return stack.formatArn({
      service: 'logs',
      resource: 'log-group',
      arnFormat: ArnFormat.COLON_RESOURCE_NAME,
      resourceName: `/aws/bedrock-agentcore/runtimes/${runtime.attrAgentRuntimeId}-DEFAULT`,
    });
  }

  /**
   * Create the runtime log group explicitly (5.12). AgentCore creates
   * `/aws/bedrock-agentcore/runtimes/<runtimeId>-DEFAULT` lazily on the
   * runtime's first log write, so nothing exists right after runtime creation
   * for a retention custom resource to act on. Declaring the group here, named
   * from the runtime id token (which orders it after the runtime), lets
   * AgentCore write into the existing group with the Environment retention
   * (30 d dev / 90 d demo). Removal follows the stateful policy.
   */
  private createRuntimeLogGroup(agent: Agent, runtime: CfnRuntime, config: InfraConfig): LogGroup {
    return new LogGroup(this, `${titleCase(agent)}RuntimeLogGroup`, {
      logGroupName: `/aws/bedrock-agentcore/runtimes/${runtime.attrAgentRuntimeId}-DEFAULT`,
      retention:
        config.observability.retentionDays === 90
          ? RetentionDays.THREE_MONTHS
          : RetentionDays.ONE_MONTH,
      removalPolicy:
        config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
  }
}

/** `planning` → `Planning`, `evaluation` → `Evaluation` (construct id prefix). */
function titleCase(agent: Agent): string {
  return agent === 'planning' ? 'Planning' : 'Evaluation';
}

/**
 * Throw for an `ArnResourceNames` accessor a runtime role must never use. A
 * runtime entry references none of these resources, so reaching one means a
 * forbidden grant slipped into `PERMISSIONS`; failing here turns that into a
 * synth error rather than a silently rendered ARN.
 */
function forbidden(field: string): never {
  throw new Error(
    `Agents_Stack ArnContext.${field}() must never be called: a runtime role references no such resource (AGENT_NO_DATA)`,
  );
}
