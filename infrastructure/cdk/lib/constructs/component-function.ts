// `lib/constructs/component-function.ts` — the standard Lambda construct every
// API/worker component uses (design "Base constructs and aspects",
// `ComponentFunction`).
//
// One `ComponentFunction` is one Component_Role: an `arm64` Lambda with its own
// IAM role, its own log group and (when asynchronous) its own on-failure queue.
// The role's data statements come only from `PERMISSIONS` through
// `toPolicyStatements` for this `componentId` and the stack's `ArnContext`
// (design mechanism 2), so there is one reviewed source for every grant. The
// construct adds exactly one statement the table does not: the own-log-group
// write (`logs:CreateLogStream`, `logs:PutLogEvents`), tagged `PLATFORM` in the
// design "Permission table" ("Every role also gets a logs statement for its own
// log group … added by the construct"). `toPolicyStatements` deliberately omits
// that statement, so the construct is the single place it is added.
//
// What the construct encapsulates (requirements 3.1, 4.6, 4.8, 5.10, 5.12,
// 5.15, 10.4–10.6, 18.6, 19.4; design "Function inventory"):
//
//  - `arm64`, `nodejs24.x` or `python3.12` (Python only for the four AI
//    component IDs, 10.4).
//  - Code from the owning package's build-output directory (`codeDir`, 19.4);
//    when that directory is missing, a credential-free synth still works by
//    falling back to an inline placeholder (design A-12, "Missing dist build
//    output"). No handler source is ever copied into `infrastructure/cdk`.
//  - A ComponentId-based physical function name `SimTJ-<Env>-<componentId>`,
//    validated by `checkPhysicalName` (8.5, via `naming.ts`).
//  - Its own log group `/aws/lambda/<functionName>` with the Environment
//    retention (30 d dev / 90 d demo, 5.12), JSON log format and the
//    application log level (`INFO` in demo, the configured `devLogLevel` in
//    dev, 5.12).
//  - X-Ray active tracing when `config.observability.tracing` is on (18.7 is
//    the state-machine side; the function side is active tracing here).
//  - `assertNoSecretEnv` over `environment`: names, ARNs and parameter paths
//    only, never a secret value (10.5, 14 criteria 35–37).
//  - `asyncInvoke` → `EventInvokeConfig` with `maxRetryAttempts` and an SQS
//    on-failure destination (SSE, TLS-only, 14-day retention) (10.6, 5.15,
//    22.7).
//  - A synth-time guard: a function with a route integration must keep
//    `timeoutSeconds` ≤ 29 (5.10), except `planning-worker`,
//    `evaluation-worker` (5.10 exception, A-44), `run-finalizer` and
//    `run-failure-handler` (state-machine invoked) — none has a route, so the
//    guard only stops a future route on a long-timeout function.
//
// The shared `TagAspect`, `LogGroupAspect` and `AwsSolutionsChecks` are applied
// once in `bin/app.ts`, not here; this construct always gives its function an
// explicit log group, so `LogGroupAspect` never has to synthesize one for it.

import * as fs from 'node:fs';

import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as destinations from 'aws-cdk-lib/aws-lambda-destinations';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

import type { InfraConfig } from '../config.js';
import type { ComponentId } from '../limits.js';
import { checkPhysicalName } from '../naming.js';
import { type ArnContext, PERMISSIONS, toPolicyStatements } from '../permissions.js';

/** The four AI component IDs that run on `python3.12`; every other is Node (10.4). */
const PYTHON_COMPONENT_IDS: ReadonlySet<ComponentId> = new Set<ComponentId>([
  'planning-api',
  'planning-worker',
  'evaluation-api',
  'evaluation-worker',
]);

/**
 * The two AI_Worker_Functions exempt from the ≤ 29 s route guard (5.10
 * exception, A-44). Neither has a route today; the exemption only prevents a
 * future route from making their 290 s timeout a synth error.
 */
const ROUTE_GUARD_EXEMPT: ReadonlySet<ComponentId> = new Set<ComponentId>([
  'planning-worker',
  'evaluation-worker',
  // Invoked by the Run state machine, never by API Gateway (5.10 applies to routes only).
  'run-finalizer',
  'run-failure-handler',
]);

/** The maximum Lambda timeout, in seconds, for a function behind API Gateway (5.10). */
const MAX_ROUTE_TIMEOUT_SECONDS = 29;

/**
 * Props for a `ComponentFunction` (design `ComponentFunctionProps`, plus the
 * two wiring inputs the construct needs to build its policy and enforce the
 * route guard, which the design's minimal interface leaves to the calling
 * stack).
 */
export interface ComponentFunctionProps {
  /** The shared, frozen configuration (retention, tracing, log level, env). */
  readonly config: InfraConfig;
  /**
   * The Environment-scoped ARN context used to render this component's
   * `PERMISSIONS` statements. The stack fills it from its constructed
   * resources; `ownLogGroupArn` is overridden by the construct with the log
   * group it creates here, so no entry can leak another role's log group.
   */
  readonly arnContext: ArnContext;
  /** The component key into `PERMISSIONS` and the physical-name suffix. */
  readonly componentId: ComponentId;
  /** Build-output directory of the owning package (19.4). */
  readonly codeDir: string;
  /** The handler entrypoint, e.g. `index.handler` or `app.handler`. */
  readonly handler: string;
  /** `python3.12` only for the four AI functions; `nodejs24.x` otherwise (10.4). */
  readonly runtime: 'nodejs24.x' | 'python3.12';
  /**
   * The function timeout in seconds. ≤ 29 behind API Gateway (5.10); 290 for
   * the AI workers (5.15); `projectDeleteTimeoutSeconds` for the delete worker
   * (22.7).
   */
  readonly timeoutSeconds: number;
  readonly memoryMiB?: number;
  /** Environment variables: names, ARNs and parameter paths only (10.5). */
  readonly environment: Record<string, string>;
  readonly reservedConcurrency?: number;
  /**
   * When set, the function is invoked asynchronously: an `EventInvokeConfig`
   * with `maxRetryAttempts` and an SQS on-failure destination is created (10.6).
   */
  readonly asyncInvoke?: { readonly maxRetryAttempts: 0 | 1 | 2 };
  /**
   * `true` when the stack integrates this function with an API Gateway route.
   * Enables the ≤ 29 s timeout guard (5.10). Optional; defaults to `false`.
   */
  readonly hasRouteIntegration?: boolean;
}

/**
 * A single Component_Role: an `arm64` Lambda with its own role, log group and
 * (when asynchronous) on-failure queue. Everything is derived from the one
 * permission table and the shared config, so a stack adds a function by naming
 * its component, code and runtime — never by hand-writing IAM.
 */
export class ComponentFunction extends Construct {
  /** The function: `arm64`, JSON logs, Environment log level, own role. */
  readonly fn: lambda.Function;
  /** The one role for this function (3.1); data statements from `PERMISSIONS` only. */
  readonly role: iam.Role;
  /** The own log group: 30 d dev / 90 d demo retention (5.12). */
  readonly logGroup: logs.LogGroup;
  /** The on-failure queue, present only when `asyncInvoke` is set (10.6). */
  readonly onFailureQueue?: sqs.Queue;
  /**
   * The component key this function was built from (the `PERMISSIONS` key and
   * the physical-name suffix). A synth-time-stable, globally-unique string — the
   * physical `functionName` is a token at synth, so consumers that need a stable
   * discriminator (e.g. the Observability_Stack's per-function alarm names and
   * construct ids) read this instead.
   */
  readonly componentId: ComponentId;

  constructor(scope: Construct, id: string, props: ComponentFunctionProps) {
    super(scope, id);

    const { config, componentId } = props;
    this.componentId = componentId;

    // Runtime must match the component class (Python only for the four AI IDs).
    const wantsPython = PYTHON_COMPONENT_IDS.has(componentId);
    if (wantsPython && props.runtime !== 'python3.12') {
      throw new Error(
        `ComponentFunction "${componentId}" is an AI function and must use python3.12 (10.4)`,
      );
    }
    if (!wantsPython && props.runtime !== 'nodejs24.x') {
      throw new Error(
        `ComponentFunction "${componentId}" must use nodejs24.x; python3.12 is reserved for the four AI functions (10.4)`,
      );
    }

    // Route guard: a routed function must stay within the API Gateway timeout
    // (5.10), except the two AI workers (5.10 exception, A-44).
    if (
      props.hasRouteIntegration === true &&
      props.timeoutSeconds > MAX_ROUTE_TIMEOUT_SECONDS &&
      !ROUTE_GUARD_EXEMPT.has(componentId)
    ) {
      throw new Error(
        `ComponentFunction "${componentId}" has a route integration and a timeout of ` +
          `${String(props.timeoutSeconds)}s; functions behind API Gateway must be <= ` +
          `${String(MAX_ROUTE_TIMEOUT_SECONDS)}s (5.10)`,
      );
    }

    // Environment carries only names, ARNs and parameter paths (10.5).
    assertNoSecretEnv(props.environment, componentId);

    // Physical function name: SimTJ-<Env>-<componentId>, prefix-checked (8.5).
    const functionName = checkPhysicalName(
      'mixedCase',
      `${config.envPrefix}${componentId}`,
      config.env,
    );

    // Own log group, created explicitly so LogGroupAspect never has to.
    this.logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: `/aws/lambda/${functionName}`,
      removalPolicy:
        config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      retention:
        config.observability.retentionDays === 90
          ? logs.RetentionDays.THREE_MONTHS
          : logs.RetentionDays.ONE_MONTH,
    });

    // Own role. The data statements come only from PERMISSIONS for this
    // component, rendered against an ArnContext whose own-log-group ARN is this
    // group. The construct then adds the one own-log statement the table omits.
    this.role = new iam.Role(this, 'Role', {
      roleName: checkPhysicalName(
        'mixedCase',
        `${config.envPrefix}${componentId}-role`,
        config.env,
      ),
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });

    const ctx: ArnContext = {
      ...props.arnContext,
      names: { ...props.arnContext.names, ownLogGroupArn: this.logGroup.logGroupArn },
    };
    const entries = PERMISSIONS.filter((entry) => entry.component === componentId);
    for (const statement of toPolicyStatements(entries, ctx)) {
      this.role.addToPolicy(statement);
    }

    // The own-log-group write (PLATFORM): not emitted by toPolicyStatements, so
    // every ComponentFunction gets exactly one such statement here (design
    // "Permission table" preamble). Scoped to this group's streams only.
    this.role.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        resources: [`${this.logGroup.logGroupArn}:*`],
      }),
    );

    // Active X-Ray tracing only when enabled (observability.tracing).
    const tracing = config.observability.tracing ? lambda.Tracing.ACTIVE : lambda.Tracing.DISABLED;

    this.fn = new lambda.Function(this, 'Function', {
      functionName,
      runtime: toRuntime(props.runtime),
      architecture: lambda.Architecture.ARM_64,
      handler: props.handler,
      code: resolveCode(this, config, componentId, props.codeDir, props.runtime),
      role: this.role,
      timeout: Duration.seconds(props.timeoutSeconds),
      ...(props.memoryMiB !== undefined ? { memorySize: props.memoryMiB } : {}),
      ...(props.reservedConcurrency !== undefined
        ? { reservedConcurrentExecutions: props.reservedConcurrency }
        : {}),
      environment: { ...props.environment },
      logGroup: this.logGroup,
      loggingFormat: lambda.LoggingFormat.JSON,
      applicationLogLevelV2: toApplicationLogLevel(config),
      systemLogLevelV2: lambda.SystemLogLevel.INFO,
      tracing,
    });

    // Asynchronous invocation: bounded retries and an SQS on-failure queue
    // (SSE, TLS-only, 14-day retention) (10.6, 5.15, 22.7).
    if (props.asyncInvoke !== undefined) {
      this.onFailureQueue = new sqs.Queue(this, 'OnFailureQueue', {
        queueName: checkPhysicalName(
          'mixedCase',
          `${config.envPrefix}${componentId}-dlq`,
          config.env,
        ),
        encryption: sqs.QueueEncryption.SQS_MANAGED,
        enforceSSL: true,
        retentionPeriod: Duration.days(14),
      });

      this.fn.configureAsyncInvoke({
        retryAttempts: props.asyncInvoke.maxRetryAttempts,
        onFailure: new destinations.SqsDestination(this.onFailureQueue),
      });
    }
  }
}

/** Map the string runtime tag to the CDK `Runtime` enum (10.4). */
function toRuntime(runtime: 'nodejs24.x' | 'python3.12'): lambda.Runtime {
  return runtime === 'python3.12' ? lambda.Runtime.PYTHON_3_12 : lambda.Runtime.NODEJS_24_X;
}

/**
 * The function application log level: `INFO` in demo, the configured
 * `devLogLevel` (`INFO` or `DEBUG`) in dev (5.12). `config.observability.logLevel`
 * already encodes this (demo forced to `INFO` by `loadConfig`).
 */
function toApplicationLogLevel(config: InfraConfig): lambda.ApplicationLogLevel {
  return config.observability.logLevel === 'DEBUG'
    ? lambda.ApplicationLogLevel.DEBUG
    : lambda.ApplicationLogLevel.INFO;
}

/**
 * Resolve the function code. When the build output exists (a directory, or a
 * `.zip` file for the Python AI functions) it is used as an asset (19.4);
 * otherwise a minimal inline placeholder keeps credential-free synth working
 * before any service has been built (A-12). When `requireBuiltCode` is true
 * (deploy workflow), a missing output is a synth error instead: every missing
 * path is reported by one validation pass, naming each component. The
 * placeholder is defined here, not copied from a handler file, so
 * `no-handler-copies.test.ts` stays satisfied.
 */
function resolveCode(
  scope: Construct,
  config: InfraConfig,
  componentId: ComponentId,
  codeDir: string,
  runtime: 'nodejs24.x' | 'python3.12',
): lambda.Code {
  if (codeExists(codeDir)) {
    return lambda.Code.fromAsset(codeDir);
  }
  if (config.requireBuiltCode) {
    scope.node.addValidation({
      validate: () => [
        `requireBuiltCode: component "${componentId}" has no build output at "${codeDir}". ` +
          `Deploying would ship a placeholder handler that fails at run time. ` +
          `Fix: run \`pnpm build\` first (or use scripts/deploy.sh). ` +
          `To synth without built code, pass -c allowPlaceholderCode=true (never for deploy).`,
      ],
    });
  }
  return lambda.Code.fromInline(placeholderSource(runtime));
}
/** `true` when `codeDir` is an existing directory, or a `.zip` file (synth-time check). */
function codeExists(codeDir: string): boolean {
  // `node:fs` is imported at module scope: a lazy `require` breaks under the
  // ESM synth bundle (`require is not defined in ES module scope`).
  try {
    const stat = fs.statSync(codeDir);
    return stat.isDirectory() || (stat.isFile() && codeDir.endsWith('.zip'));
  } catch {
    return false;
  }
}
/** A do-nothing handler body for the chosen runtime (placeholder only). */
function placeholderSource(runtime: 'nodejs24.x' | 'python3.12'): string {
  if (runtime === 'python3.12') {
    return 'def handler(event, context):\n    raise RuntimeError("placeholder: build the owning service before deploy")\n';
  }
  return 'exports.handler = async () => { throw new Error("placeholder: build the owning service before deploy"); };\n';
}

/**
 * Reject any environment value that looks like a secret (10.5, 14 criteria
 * 35–37). The environment of a `ComponentFunction` carries only resource names,
 * ARNs and SSM/Secrets *paths* — never a secret value. This is a shape check,
 * not a classifier: it blocks the forms a pasted secret takes.
 */
export function assertNoSecretEnv(environment: Record<string, string>, componentId: string): void {
  for (const [key, value] of Object.entries(environment)) {
    // A key whose name itself announces a secret value.
    if (/secret|password|passwd|token|apikey|api[_-]?key|private[_-]?key|credential/i.test(key)) {
      // `*Arn`, `*Name` and `*Path` references to a secret container are fine;
      // a bare secret-named key carrying an opaque value is not.
      if (!/(arn|name|path|uri|url|id)$/i.test(key)) {
        throw new Error(
          `ComponentFunction "${componentId}" environment key "${key}" looks like a secret value; pass a name, ARN or parameter path instead (10.5)`,
        );
      }
    }
    // A value that is an unsafe plaintext secret marker or a PEM private key.
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)) {
      throw new Error(
        `ComponentFunction "${componentId}" environment key "${key}" carries a private key; environment holds names and ARNs only (10.5)`,
      );
    }
  }
}

/** The stack this construct belongs to (test and wiring convenience). */
export function owningStack(construct: Construct): Stack {
  return Stack.of(construct);
}
