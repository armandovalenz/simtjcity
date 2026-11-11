// `lib/stacks/cost-stack.ts` — the Cost_Stack (`SimTJ-<Env>-Cost`).
//
// Two unrelated-looking but co-located concerns the design groups here
// (design "Cost_Stack", IS-15, G-14):
//
//   1. A single monthly `AWS::Budgets::Budget` that watches this Environment's
//      spend (by the `simtj:env` cost-allocation tag) and emails `alertEmails`
//      as actual spend crosses 50/80/100 % and when the month is forecast to
//      reach 100 % (5.1, 5.2).
//   2. The Limits_Parameters: one SSM `String` parameter per `LIMIT_DEFINITIONS`
//      entry at `/simtj/<env>/limits/<name>`, plus the Fallback_Flag at
//      `/simtj/<env>/flags/fallbackMode` (`demo` only). These are the control
//      plane the runtime reads — each reader role is granted `ssm:GetParameter`
//      on exactly its parameter(s) through `PERMISSIONS` (5.5, 7.1).
//
// This stack creates no IAM. The consuming roles (e.g. `area`, `run-create`,
// `demand-input`, `project-delete-worker`) read their limits through their own
// least-privilege grants from `PERMISSIONS`; nothing here attaches a policy.
//
// PARAMETER PATHS ARE A CONTRACT. `lib/permissions.ts` renders the reader grants
// against these exact names:
//   - `limits`       ref → `/simtj/<env>/limits/<name>`   (SSM_LIMIT_PREFIX)
//   - `fallbackFlag` ref → `/simtj/<env>/flags/fallbackMode`
// so the parameters created here MUST live at those paths or a reader's
// `ssm:GetParameter` ARN would not match the parameter and every read would be
// denied. `LIMITS_PATH_PREFIX` / `FALLBACK_FLAG_PATH` below mirror the
// permission renderer; the colocated test and the cross-stack policy tests pin
// the two together. (The design prose "/simtj/demo/demo/fallbackMode" is a typo
// for this path; the permission ARN is the binding contract — G-14.)
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Cost` via the `p()` helper, typed props only,
// no `fromLookup`, no `tryGetContext`. The budget and parameters are stateless
// (they are rebuilt from config on every deploy), so they carry no `cfg.removal`
// policy of their own.

import { Stack } from 'aws-cdk-lib';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import { ParameterTier, StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';
import { LIMIT_DEFINITIONS, type LimitName } from '../limits.js';

/**
 * The SSM path prefix every Limits_Parameter lives under. Mirrors
 * `SSM_LIMIT_PREFIX` in `lib/permissions.ts`: a reader's `ssm:GetParameter` ARN
 * is `…:parameter/simtj/<env>/limits/<name>`, so the parameter name must be
 * `/simtj/<env>/limits/<name>`.
 */
const LIMITS_PATH_SEGMENT = 'limits' as const;

/**
 * The Fallback_Flag path segment. Mirrors the `fallbackFlag` ref in
 * `lib/permissions.ts`, which renders `…:parameter/simtj/<env>/flags/fallbackMode`.
 */
const FALLBACK_FLAG_SEGMENT = 'flags/fallbackMode' as const;

/** The Fallback_Flag default value: the fallback path is off until flipped (7.1). */
const FALLBACK_FLAG_DEFAULT = 'off' as const;

/** Actual-spend notification thresholds, in percent of the budget (5.2). */
const ACTUAL_THRESHOLD_PERCENTS = [50, 80, 100] as const;

/** Forecasted-spend notification threshold, in percent of the budget (5.2). */
const FORECASTED_THRESHOLD_PERCENT = 100 as const;

/**
 * A handle over the Limits_Parameters this stack creates, so a consuming stack
 * (or a test) can build the parameter ARN or the wildcard path ARN without
 * re-deriving the path convention. The ARNs it returns are identical to the
 * ones `toPolicyStatements` renders for a `limits` resource ref (design
 * "Exposes `limits: LimitsHandle`").
 */
export interface LimitsHandle {
  /** The ARN of one named Limits_Parameter, `…:parameter/simtj/<env>/limits/<name>`. */
  parameterArn(name: LimitName): string;
  /** The wildcard ARN over every Limits_Parameter, `…:parameter/simtj/<env>/limits/*`. */
  pathArn(): string;
}

/** Props for the Cost_Stack: only the shared frozen config (design). */
export type CostStackProps = SimtjStackProps;

/**
 * The spend guardrail and runtime limits of one Environment (Requirement 5, 7).
 *
 * Exposes `limits` (a `LimitsHandle`) and `fallbackFlag` (the Fallback_Flag
 * `StringParameter`, or `undefined` in `dev`) as typed construct references.
 * This stack grants nothing; readers add their own scoped `ssm:GetParameter`
 * statements from `PERMISSIONS`.
 */
export class CostStack extends SimtjStack {
  /** A handle for building Limits_Parameter ARNs (matches `PERMISSIONS`). */
  readonly limits: LimitsHandle;

  /** The Fallback_Flag parameter, created in `demo` only (7.1); `undefined` in `dev`. */
  readonly fallbackFlag: StringParameter | undefined;

  constructor(scope: Construct, name: string, props: CostStackProps) {
    // `bin/app.ts` passes `p('Cost')` = `SimTJ-<Env>-Cost`; `SimtjStack` sets it
    // as the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;
    const { env } = config;

    // 1. Monthly cost budget --------------------------------------------------
    //
    // `SimTJ-<Env>-Monthly`, COST / MONTHLY, amount `monthlyBudgetUsd`. The cost
    // filter `TagKeyValue: user:simtj:env$<env>` scopes the budget to this
    // Environment's resources, which the `TagAspect` tags `simtj:env=<env>`
    // (the `user:` prefix and `$` separator are the Budgets cost-filter syntax).
    // One subscriber entry per alert email, across four notifications: ACTUAL at
    // 50/80/100 % and FORECASTED at 100 % (5.1, 5.2).
    const subscribers: CfnBudget.SubscriberProperty[] = config.cost.alertEmails.map((address) => ({
      subscriptionType: 'EMAIL',
      address,
    }));

    const notificationsWithSubscribers: CfnBudget.NotificationWithSubscribersProperty[] = [
      ...ACTUAL_THRESHOLD_PERCENTS.map((threshold) => ({
        notification: {
          notificationType: 'ACTUAL',
          comparisonOperator: 'GREATER_THAN',
          threshold,
          thresholdType: 'PERCENTAGE',
        },
        subscribers,
      })),
      {
        notification: {
          notificationType: 'FORECASTED',
          comparisonOperator: 'GREATER_THAN',
          threshold: FORECASTED_THRESHOLD_PERCENT,
          thresholdType: 'PERCENTAGE',
        },
        subscribers,
      },
    ];

    new CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: `${config.envPrefix}Monthly`,
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: config.cost.monthlyBudgetUsd, unit: 'USD' },
        // Scope the budget to this Environment's resources by the `simtj:env`
        // cost-allocation tag. The tag must be activated once in Billing before
        // the filter matches (a README prerequisite, design "Cost_Stack").
        costFilters: { TagKeyValue: [`user:simtj:env$${env}`] },
      },
      notificationsWithSubscribers,
    });

    // 2. Limits_Parameters ----------------------------------------------------
    //
    // One SSM `String` parameter per `LIMIT_DEFINITIONS` entry at
    // `/simtj/<env>/limits/<name>`, value the default as a decimal string
    // (design "Limits_Parameters"). Standard tier: the values are short and well
    // under the 4 KB Standard limit, and Standard parameters are free. Each
    // parameter is read by exactly its reader roles' `ssm:GetParameter` grants.
    for (const def of LIMIT_DEFINITIONS) {
      new StringParameter(this, `Limit-${def.name}`, {
        parameterName: this.limitParameterName(def.name),
        // The resolved value: a context `limits` override is deployed, not only
        // validated. `runTaskTimeoutSeconds` mirrors `compute.runTaskTimeoutSeconds`
        // (IR-012, SR-06), the value the run machine's task step uses.
        stringValue: String(
          def.name === 'runTaskTimeoutSeconds'
            ? config.compute.runTaskTimeoutSeconds
            : config.limits[def.name],
        ),
        tier: ParameterTier.STANDARD,
        description: `Runtime limit ${def.name} for ${env} (${def.requestId}).`,
      });
    }

    // 3. Fallback_Flag --------------------------------------------------------
    //
    // `/simtj/<env>/flags/fallbackMode` = `off`, created in `demo` only (7.1).
    // The Web_Stack's Runtime_Config reads it with
    // `StringParameter.valueForStringParameter` in `demo` and uses the literal
    // `off` in `dev`, so no parameter is needed in `dev`.
    this.fallbackFlag =
      env === 'demo'
        ? new StringParameter(this, 'FallbackFlag', {
            parameterName: this.fallbackFlagParameterName(),
            stringValue: FALLBACK_FLAG_DEFAULT,
            tier: ParameterTier.STANDARD,
            description: `Fallback mode flag for ${env} (7.1); off until deliberately flipped.`,
          })
        : undefined;

    // The handle returns ARNs identical to the ones `toPolicyStatements` renders
    // for a `limits` ref, so a reader grant and the parameter it reads always
    // agree on the ARN (G-14).
    this.limits = {
      parameterArn: (limitName: LimitName): string =>
        this.ssmParameterArn(this.limitParameterName(limitName)),
      pathArn: (): string => this.ssmParameterArn(`/simtj/${env}/${LIMITS_PATH_SEGMENT}/*`),
    };
  }

  /** `/simtj/<env>/limits/<name>` — the Limits_Parameter name for `name`. */
  private limitParameterName(name: LimitName): string {
    return `/simtj/${this.config.env}/${LIMITS_PATH_SEGMENT}/${name}`;
  }

  /** `/simtj/<env>/flags/fallbackMode` — the Fallback_Flag parameter name. */
  private fallbackFlagParameterName(): string {
    return `/simtj/${this.config.env}/${FALLBACK_FLAG_SEGMENT}`;
  }

  /**
   * Build the SSM parameter ARN for a parameter name, matching the
   * `ssmParameterArn` renderer in `lib/permissions.ts`:
   * `arn:<partition>:ssm:<region>:<account>:parameter<name>` (the leading slash
   * of the name is part of the `parameter<name>` resource segment).
   */
  private ssmParameterArn(parameterName: string): string {
    return Stack.of(this).formatArn({
      service: 'ssm',
      resource: 'parameter',
      // `formatArn` joins resource and resourceName with `/`, and the parameter
      // name already starts with `/`, which yields `parameter/simtj/<env>/…` —
      // exactly `SSM_LIMIT_PREFIX` rendering in permissions.ts.
      resourceName: parameterName.replace(/^\//, ''),
    });
  }
}
