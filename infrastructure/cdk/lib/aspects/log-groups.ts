// `lib/aspects/log-groups.ts` — the `LogGroupAspect` that guarantees every
// Lambda function has an explicit, retention-bounded log group.
//
// Requirement 4 criterion 6 / Requirement 5 criterion 12: no Lambda function
// creates an implicit `/aws/lambda/<name>` log group with the account-default
// "never expire" retention. `ComponentFunction` (task 7.3) already gives every
// first-party function its own retained log group, but CDK also synthesizes
// framework functions nobody writes by hand — custom-resource providers, the
// `BucketDeployment` handler, the S3 auto-delete-objects provider — and those
// would otherwise leak an unbounded log group.
//
// This aspect is the safety net for exactly those functions. It runs over the L1
// `AWS::Lambda::Function` resources (framework functions are only reachable at
// L1) and, for any function whose `LoggingConfig.LogGroup` is not already set,
// creates a `/aws/lambda/<Ref>` group with the Environment retention and removal
// policy, points the function's `LoggingConfig` at it with `LogFormat: JSON`,
// and adds the dependency so CloudFormation creates the group before the
// function (otherwise Lambda would create the implicit one first). A function
// that already has an explicit log group — every `ComponentFunction` — is left
// untouched, so the aspect never double-manages a group.
//
// Two node kinds reach `AWS::Lambda::Function`. Most functions synthesize as a
// typed `CfnFunction`. But CDK's `CustomResourceProvider` emits its handler
// Lambda as a RAW `CfnResource` with `cfnResourceType === 'AWS::Lambda::Function'`
// — not a `CfnFunction` instance — so gating only on `CfnFunction` skipped the
// four provider handlers CDK generates (S3 auto-delete-objects, the
// cross-region export reader/writer, the OIDC provider), leaving each with an
// unbounded log group and failing the whole-app scan. This aspect therefore
// handles BOTH node kinds: the typed `CfnFunction` branch for first-party and
// most framework functions, and a raw `CfnResource` branch (property overrides)
// for the `CustomResourceProvider` handlers, completing the design R-10 coverage.
//
// Timing nuance — two of those four providers are created LATE. The S3
// auto-delete-objects and OIDC provider handlers already exist when the aspect
// walks the tree, so the raw-`CfnResource` branch above catches them. But CDK's
// cross-region export writer/reader providers (Web_Cert_Stack writes, Web_Stack
// reads, because the CloudFront cert lives in `us-east-1`) are synthesized by
// `resolveReferences` during the `prepareApp` phase, which runs AFTER aspects
// have finished visiting the tree. An aspect visit can never see them. To close
// that gap the aspect also registers a per-stack late sweep (`node.addValidation`)
// the first time it visits a `Stack`: `validate()` runs after `prepareApp` and
// before template synthesis — the one hook where those late providers already
// exist and the template can still be amended. The sweep applies the exact same
// retention-bounded JSON log group to any raw Lambda function it has not already
// managed, so every cross-region provider handler is covered too.
//
// Applied once across the app in `bin/app.ts` (design "Aspects applied in
// bin/app.ts"). The whole-app scan (test task 8, risk R-10) then asserts no
// `AWS::Lambda::Function` lacks `LoggingConfig.LogGroup`, catching any function
// a future CDK construct adds that this aspect somehow misses.

import { createHash } from 'node:crypto';
import { CfnResource, RemovalPolicy, Stack, type IAspect } from 'aws-cdk-lib';
import { CfnFunction } from 'aws-cdk-lib/aws-lambda';
import { CfnLogGroup } from 'aws-cdk-lib/aws-logs';
import type { IConstruct } from 'constructs';

import type { InfraConfig } from '../config.js';
import { LEGACY_LOG_GROUPS } from './log-group-legacy-ids.js';

/** Props for the `LogGroupAspect`. */
export interface LogGroupAspectProps {
  /**
   * The log-group retention in days, from `InfraConfig.observability`
   * (30 in `dev`, 90 in `demo`). Applied to every log group this aspect creates.
   */
  readonly retentionDays: InfraConfig['observability']['retentionDays'];
  /**
   * The removal policy for the created log groups, derived from the Environment:
   * `RETAIN` in `demo`, `DESTROY` in `dev` (following `InfraConfig.removal`).
   */
  readonly removalPolicy: RemovalPolicy;
}

/**
 * Build a `LogGroupAspect` from the shared config. `demo` retains its framework
 * log groups (matching stateful-resource retention); `dev` destroys them with
 * the stack.
 */
export function logGroupAspectFromConfig(config: InfraConfig): LogGroupAspect {
  return new LogGroupAspect({
    retentionDays: config.observability.retentionDays,
    removalPolicy:
      config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
}

/**
 * Ensures every `AWS::Lambda::Function` has an explicit, retention-bounded log
 * group with JSON log format.
 */
export class LogGroupAspect implements IAspect {
  private readonly retentionDays: number;
  private readonly removalPolicy: RemovalPolicy;
  /**
   * Raw `CfnResource` Lambda functions this aspect has already managed. Unlike a
   * typed `CfnFunction` (whose `loggingConfig` is read back via
   * `hasExplicitLogGroup`), a raw resource's property overrides are not readable
   * for an idempotent revisit guard, so track handled nodes here and skip them
   * on a repeat visit.
   */
  private readonly managedRawFunctions = new WeakSet<IConstruct>();
  /**
   * Stacks that already have the late-sweep validation registered, so a repeat
   * visit of the same `Stack` does not attach the sweep more than once.
   */
  private readonly sweptStacks = new WeakSet<Stack>();
  /** Log group names already issued per stack, to keep every name unique. */
  private readonly usedNames = new WeakMap<Stack, Set<string>>();

  constructor(props: LogGroupAspectProps) {
    this.retentionDays = props.retentionDays;
    this.removalPolicy = props.removalPolicy;
  }

  visit(node: IConstruct): void {
    // `CfnFunction extends CfnResource`, so test the typed subclass FIRST and
    // return — a real `CfnFunction` must never fall into the raw branch and be
    // double-handled.
    if (node instanceof CfnFunction) {
      if (hasExplicitLogGroup(node)) return;

      const stack = Stack.of(node);
      const logGroup = this.createLogGroup(stack, node);

      // Point the function at the managed group and standardize the log format,
      // matching `ComponentFunction`'s JSON logging. The function references the
      // group's name, so the dependency runs function → group only.
      node.loggingConfig = {
        logGroup: logGroup.ref,
        logFormat: 'JSON',
      };

      // The group must exist before the function, or Lambda creates the implicit
      // unbounded one on first invocation.
      node.addResourceDependency(logGroup);
      return;
    }

    // CDK's `CustomResourceProvider` emits its handler Lambda as a raw
    // `CfnResource` of type `AWS::Lambda::Function`, not a `CfnFunction`. Handle
    // it through property overrides so these framework provider handlers also
    // get a retention-bounded JSON log group.
    if (node instanceof CfnResource && node.cfnResourceType === 'AWS::Lambda::Function') {
      this.manageRawFunction(node);
      return;
    }

    // Register a one-time late sweep per stack. `validate()` runs after
    // `prepareApp` has created the cross-region export writer/reader providers
    // that the tree walk above cannot see, so the sweep is the only place those
    // late raw Lambda functions can still be given a managed log group.
    if (node instanceof Stack && !this.sweptStacks.has(node)) {
      this.sweptStacks.add(node);
      const stack = node;
      node.node.addValidation({
        // An arrow function captures `this` lexically, so the sweep runs against
        // this aspect instance without aliasing `this` to a local.
        validate: (): string[] => {
          this.sweepRawFunctions(stack);
          return [];
        },
      });
      return;
    }
  }

  /**
   * Give a raw `CfnResource` Lambda function (a `CustomResourceProvider` handler)
   * a retention-bounded JSON log group, idempotently. Skips a function this
   * aspect has already managed, guarding against both aspect revisits and the
   * late sweep re-touching a function the tree walk already covered.
   */
  private manageRawFunction(node: CfnResource): void {
    if (this.managedRawFunctions.has(node)) return;

    const stack = Stack.of(node);
    const logGroup = this.createLogGroup(stack, node);

    node.addPropertyOverride('LoggingConfig.LogGroup', logGroup.ref);
    node.addPropertyOverride('LoggingConfig.LogFormat', 'JSON');
    node.addResourceDependency(logGroup);
    this.managedRawFunctions.add(node);
  }

  /**
   * Walk a stack's descendants for raw `AWS::Lambda::Function` resources and
   * manage any this aspect has not already handled. Runs from the per-stack
   * validation hook, after `prepareApp`, so it catches the cross-region export
   * provider handlers CDK synthesizes during reference resolution.
   */
  private sweepRawFunctions(stack: Stack): void {
    for (const node of stack.node.findAll()) {
      if (
        node instanceof CfnResource &&
        !(node instanceof CfnFunction) &&
        node.cfnResourceType === 'AWS::Lambda::Function'
      ) {
        this.manageRawFunction(node);
      }
    }
  }

  /**
   * Create a retention-bounded `/aws/lambda/...` log group for a function. The
   * name is the synth-time stack name + the function's construct id, never the
   * function's `Ref` (that would form a dependency cycle).
   *
   * The logical ID derives from the function's construct PATH (a short hash), not
   * from visit order, so adding or removing an unrelated function never renames
   * an existing group. Already-deployed groups keep their deployed ID and name
   * through `LEGACY_LOG_GROUPS`. Two framework handlers in one stack can share a
   * construct id (`Handler`); the later one gets the path hash appended to its
   * name so `CreateLogGroup` does not collide.
   */
  private createLogGroup(stack: Stack, fn: CfnResource): CfnLogGroup {
    const path = fn.node.path;
    const hash = createHash('sha256').update(path).digest('hex').slice(0, 8);
    const legacy = LEGACY_LOG_GROUPS[path];
    const used = this.usedNames.get(stack) ?? new Set<string>();
    this.usedNames.set(stack, used);
    const base = `/aws/lambda/${stack.stackName}-${fn.node.id}`;
    const logGroupName = legacy?.logGroupName ?? (used.has(base) ? `${base}-${hash}` : base);
    used.add(logGroupName);
    const logGroup = new CfnLogGroup(stack, `LogGroupAspect-LogGroup-${hash}`, {
      logGroupName,
      retentionInDays: this.retentionDays,
    });
    if (legacy) logGroup.overrideLogicalId(legacy.logicalId);
    logGroup.applyRemovalPolicy(this.removalPolicy);
    return logGroup;
  }
}
/**
 * Does the function already declare `LoggingConfig.LogGroup`? Reads the L1
 * `loggingConfig` property defensively: it may be unset, a plain object, or a
 * token, and only a concrete `logGroup` value counts as "already managed".
 */
export function hasExplicitLogGroup(fn: CfnFunction): boolean {
  const config: unknown = fn.loggingConfig;
  if (config === undefined || config === null) return false;
  if (typeof config !== 'object') return false;
  const logGroup = (config as { logGroup?: unknown }).logGroup;
  return logGroup !== undefined && logGroup !== null && logGroup !== '';
}
